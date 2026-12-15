import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
import vm from 'node:vm';

// Round 35 / #1583 scale rule (RT #1488): the signed-out front page is public, so
// visitors inside the window share one database read per language.

const ids=['11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222'];
const at='2026-12-15T00:00:00.000Z';
function load(){
 const deps={
  'server-only':{},
  '@/lib/posts/feed-cursor':{parseFeedCursor:c=>({id:c.id,eaten_at:c.eaten_at}),validTimestamp:t=>typeof t==='string'&&!Number.isNaN(Date.parse(t))},
  './public-read':{readPublicMeals:async(db,sel)=>sel.map(id=>({id,handle:'h',avatar_url:null,eaten_at:at,caption:'',status:'ready',visibility:'everyone',photos:[{url:'/x',width:1,height:1}],items:[],like_count:0,comment_count:0,liked_by_me:false,follow_state:null,example:false}))},
 };
 const code=ts.transpileModule(readFileSync(new URL('../src/lib/social/public-feed.ts',import.meta.url),'utf8'),
  {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const exports={};
 vm.runInNewContext(code,{exports,require:name=>{assert.ok(name in deps,'Unexpected dependency '+name);return deps[name];}});
 return exports;
}
function db(count){return {calls:0,rpc:async()=>{count.calls++;return {data:ids.map((id,i)=>({id,eaten_at:at,has_more:i===ids.length-1})),error:null};}};}

test('two signed-out visits inside the window make one public-feed read',async()=>{
 const {readSharedFirstPage,PUBLIC_FIRST_PAGE_SHARE_WINDOW_MS}=load();
 assert.ok(PUBLIC_FIRST_PAGE_SHARE_WINDOW_MS<=60_000,'shared at most 60s');
 const count={calls:0};
 const first=await readSharedFirstPage(db(count),'en');
 const afterFirst=count.calls;
 assert.ok(afterFirst>=1,'the first visit reads');
 // A second visitor with a different client, same language, inside the window: served from the shared read.
 const second=await readSharedFirstPage(db(count),'en');
 assert.equal(second,first,'same shared page');
 assert.equal(count.calls,afterFirst,'the second visit does not read again');
 // A different language is its own shared read.
 await readSharedFirstPage(db(count),'ja');
 const afterJa=count.calls;
 assert.ok(afterJa>afterFirst,'a new language reads');
 // Alternating visitors must not thrash a single slot: en is still shared.
 const again=await readSharedFirstPage(db(count),'en');
 assert.equal(again,first,'en page still shared after a ja visit');
 assert.equal(count.calls,afterJa,'the en revisit after ja does not read again');
 // Two visitors arriving inside the same read share one database read.
 const shared2=load(), burst={calls:0};
 const concurrent=await Promise.all([shared2.readSharedFirstPage(db(burst),'en'),shared2.readSharedFirstPage(db(burst),'en')]);
 assert.equal(concurrent[0],concurrent[1],'concurrent visitors share the same page');
 const idsRead=burst.calls;
 assert.equal(idsRead,1,'a burst of two visitors makes exactly one public-meal read');
});
