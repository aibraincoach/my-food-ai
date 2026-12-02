import test from 'node:test';
import assert from 'node:assert/strict';
import {createClient} from '@supabase/supabase-js';
import {getProfileGrid,getProfilePreview} from '../src/lib/posts/grid.ts';
import {listSaved,savedForSource} from '../src/lib/posts/saved.ts';
import {encodeCollectionCursor,parseCollectionCursor} from '../src/lib/posts/collection-cursor.ts';
const owner='11111111-1111-4111-8111-111111111111';
const id=n=>'22222222-2222-4222-8222-'+String(n).padStart(12,'0');
const at='2026-12-01T12:00:00.123456+00:00';
function fixture(count){
 const state={rows:Array.from({length:count},(_,i)=>({id:id(count-i),user_id:owner,caption:'meal',name:'meal '+(count-i),status:'processing',eaten_at:at,created_at:at,post_media:[],source_post_id:null,items:[],drinks:[],last_logged_at:null})),calls:[]};
 const db=createClient('https://fixture.invalid','offline',{global:{fetch:async(input)=>{
  const url=new URL(input instanceof Request?input.url:String(input)),q=url.searchParams;state.calls.push(url);
  assert.ok(['/rest/v1/posts','/rest/v1/saved_meals'].includes(url.pathname),'unexpected enrichment/read '+url.pathname);
  assert.equal(q.get('user_id'),'eq.'+owner);assert.equal(q.get('order'),url.pathname.endsWith('/posts')?'eaten_at.desc,id.desc':q.has('source_post_id')?'created_at.desc':'created_at.desc,id.desc');
  let rows=[...state.rows];const boundary=q.get('or');if(boundary){const match=/id.lt.([0-9a-f-]+)/.exec(boundary);assert.ok(boundary.includes(at));rows=rows.filter(row=>row.id<match[1]);}
  if(q.has('source_post_id'))rows=rows.filter(row=>row.source_post_id===q.get('source_post_id').slice(3));
  if(q.has('name')){const value=q.get('name').slice(7,-1).replace(/\\([\\%_])/g,'$1').toLowerCase();rows=rows.filter(row=>row.name.toLowerCase().includes(value));}
  rows.sort((a,b)=>b.id.localeCompare(a.id));return Response.json(rows.slice(0,Number(q.get('limit'))));
 }}});return{db,state};
}
test('cursor preserves sub-millisecond boundary and rejects filter injection',()=>{
 const value={at,id:id(24)};assert.deepEqual(parseCollectionCursor(encodeCollectionCursor(value)),value);
 for(const bad of ['', '!!!',encodeCollectionCursor({at:'2026-12-01),id.gt.0',id:id(1)}),encodeCollectionCursor({at,id:'bad'})])assert.throws(()=>parseCollectionCursor(bad));
});
for(const kind of ['Profile','Saved'])test(kind+' keyset retains every remaining original once across insertion/deletion and tied timestamps',async()=>{
 const {db,state}=fixture(kind==='Profile'?60:25),size=kind==='Profile'?24:12;
 const load=async cursor=>{const page=kind==='Profile'?await getProfileGrid(db,owner,cursor):await listSaved(db,owner,cursor);return{rows:page.posts??page.meals,next:page.next};};
 const first=await load();assert.equal(first.rows.length,size);assert.equal(state.calls[0].searchParams.get('limit'),String(size+1));
 const expected=state.rows.map(row=>row.id);const deleted=state.rows[size+2].id;
 // A new meal precedes the cursor; deleting an unseen meal cannot shift offsets.
 state.rows.push({...state.rows[0],id:id(1000)});state.rows=state.rows.filter(row=>row.id!==deleted);
 const seen=first.rows.map(row=>row.id);let cursor=first.next;
 while(cursor){const page=await load(parseCollectionCursor(cursor));seen.push(...page.rows.map(row=>row.id));cursor=page.next;}
 assert.deepEqual(seen,expected.filter(value=>value!==deleted));assert.equal(new Set(seen).size,seen.length);
 const refreshed=await load();assert.equal(refreshed.rows[0].id,id(1000));
});
test('About reads only its three visible tiles without a lookahead or paginator',async()=>{
 const {db,state}=fixture(60);assert.equal((await getProfilePreview(db,owner)).length,3);assert.equal(state.calls.length,1);assert.equal(state.calls[0].searchParams.get('limit'),'3');
});
test('Saved searches the complete collection and escapes literal wildcard characters',async()=>{
 const{db,state}=fixture(25);state.rows[24].name='Lime 10%_\\ special';
 const page=await listSaved(db,owner,undefined,'10%_\\');assert.equal(page.meals.length,1);assert.equal(page.meals[0].id,id(1));assert.equal(state.calls[0].searchParams.get('name'),'ilike.%10\\%\\_\\\\%');
});
test('unknown bookmark lookup targets the source even beyond the first page',async()=>{
 const{db,state}=fixture(25);state.rows[24].source_post_id=id(500);assert.equal(await savedForSource(db,owner,id(500)),id(1));assert.equal(state.calls.length,1);assert.equal(state.calls[0].searchParams.get('source_post_id'),'eq.'+id(500));assert.equal(state.calls[0].searchParams.get('limit'),'1');
});
