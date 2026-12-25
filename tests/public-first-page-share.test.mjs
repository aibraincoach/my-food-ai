import {sharedNumbersModules} from './fixtures/shared-numbers-modules.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
import vm from 'node:vm';

// Round 35 / #1583 scale rule (RT #1488): the signed-out front page is public, so
// visitors inside the window share one database read per language.

const ids=['11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222'];
const at='2026-12-15T00:00:00.000Z';
function load(clock={now:Date.parse('2026-12-15T00:00:00.000Z')}){
 const logs=[];
 const deps={
  'server-only':{},
  '@/lib/posts/feed-cursor':{parseFeedCursor:c=>({id:c.id,eaten_at:c.eaten_at}),validTimestamp:t=>typeof t==='string'&&!Number.isNaN(Date.parse(t))},
  './public-read':{readPublicMeals:async(db,sel)=>sel.map(id=>({id,handle:'h',avatar_url:null,eaten_at:at,caption:'',status:'ready',visibility:'everyone',photos:[{url:'/x',width:1,height:1}],items:[],like_count:0,comment_count:0,liked_by_me:false,follow_state:null,example:false}))},
 };
 const code=ts.transpileModule(readFileSync(new URL('../src/lib/social/public-feed.ts',import.meta.url),'utf8'),
  {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const exports={};
 vm.runInNewContext(code,{exports,Date:{now:()=>clock.now},console:{error:line=>logs.push(String(line))},require:name=>{if(sharedNumbersModules[name])return sharedNumbersModules[name];assert.ok(name in deps,'Unexpected dependency '+name);return deps[name];}});
 return Object.assign(exports,{logs,clock});
}
function db(count){return {calls:0,rpc:async(name)=>{if(name==='public_meal_group_links')return {data:[],error:null};count.calls++;return {data:ids.map((id,i)=>({id,eaten_at:at,has_more:i===ids.length-1,group_id:null,member_ids:[id]})),error:null};}};}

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

// #1840: a failed refresh serves the last good page (under 10 minutes old);
// with no last good page the waiting visitors share one more read.
function switchableDb(){
 const state={calls:0,fail:0};
 return {state,rpc:async(name)=>{
  if(name==='public_meal_group_links')return {data:[],error:null};
  state.calls++;
  if(state.fail>0){state.fail--;return {data:null,error:{message:'timeout'}};}
  return {data:ids.map((id,i)=>({id,eaten_at:at,has_more:i===ids.length-1,group_id:null,member_ids:[id]})),error:null};
 }};
}
const MIN=60_000;

test('a failed refresh with a 2-minute-old last good page serves it to all three waiting visitors with one read',async()=>{
 const {readSharedFirstPage,logs,clock}=load();
 const db=switchableDb();
 const good=await readSharedFirstPage(db,'en');
 assert.equal(db.state.calls,1);
 clock.now+=2*MIN; // past the 60s window, inside the 10-minute stale limit
 db.state.fail=1;
 const callsBefore=db.state.calls;
 const waiting=await Promise.all([readSharedFirstPage(db,'en'),readSharedFirstPage(db,'en'),readSharedFirstPage(db,'en')]);
 assert.equal(db.state.calls-callsBefore,1,'three waiting visitors make one read');
 for(const page of waiting)assert.equal(page,good,'all three get the old page');
 assert.ok(logs.some(l=>l.includes('refresh failed')),'refresh failure is logged');
 assert.ok(logs.some(l=>l.includes('serving stale page')),'stale serve is logged');
 // The window is not extended by a stale serve: the next visitor after it tries fresh.
 db.state.fail=0;
 const fresh=await readSharedFirstPage(db,'en');
 assert.notEqual(fresh,good,'the next visitor reads fresh after a stale serve');
 assert.equal(db.state.calls-callsBefore,2);
});

test('with no last good page, three waiting visitors share exactly one more read and get its page',async()=>{
 const {readSharedFirstPage}=load();
 const db=switchableDb();
 db.state.fail=1; // first read fails, the shared second read succeeds
 const waiting=await Promise.all([readSharedFirstPage(db,'en'),readSharedFirstPage(db,'en'),readSharedFirstPage(db,'en')]);
 assert.equal(db.state.calls,2,'exactly two reads in total');
 assert.equal(new Set(waiting).size,1,'all three get the same second-read page');
 assert.deepEqual(waiting[0].cards.map(c=>c.id),ids);
});

test('when both reads fail all three reject, nothing is cached, and the next visitor reads fresh',async()=>{
 const {readSharedFirstPage}=load();
 const db=switchableDb();
 db.state.fail=2;
 const results=await Promise.allSettled([readSharedFirstPage(db,'en'),readSharedFirstPage(db,'en'),readSharedFirstPage(db,'en')]);
 assert.equal(db.state.calls,2,'the waiting visitors share the second read');
 assert.ok(results.every(r=>r.status==='rejected'),'all three reject');
 db.state.fail=0;
 const next=await readSharedFirstPage(db,'en');
 assert.equal(db.state.calls,3,'the next visitor reads fresh');
 assert.deepEqual(next.cards.map(c=>c.id),ids,'the fresh read is served and kept');
});

test('a last good page older than 10 minutes is not served',async()=>{
 const {readSharedFirstPage,PUBLIC_FIRST_PAGE_STALE_MS,clock}=load();
 assert.equal(PUBLIC_FIRST_PAGE_STALE_MS,10*MIN);
 const db=switchableDb();
 await readSharedFirstPage(db,'en');
 clock.now+=10*MIN+1;
 db.state.fail=2;
 await assert.rejects(readSharedFirstPage(db,'en'),'an expired last good page is not served');
 assert.equal(db.state.calls,3,'one failed read and one shared retry after the last good read');
});
