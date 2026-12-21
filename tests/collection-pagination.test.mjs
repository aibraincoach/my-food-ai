import test from 'node:test';
import assert from 'node:assert/strict';
import {createClient} from '@supabase/supabase-js';
import {getProfileGrid,getProfilePreview,getProfileGridPost,getProfileGridCount} from '../src/lib/posts/grid.ts';
import {listSaved,savedForSource} from '../src/lib/posts/saved.ts';
import {encodeCollectionCursor,parseCollectionCursor} from '../src/lib/posts/collection-cursor.ts';
const owner='11111111-1111-4111-8111-111111111111';
const id=n=>'22222222-2222-4222-8222-'+String(n).padStart(12,'0');
const at='2026-12-01T12:00:00.123456+00:00';
 function fixture(count){
 const state={rows:Array.from({length:count},(_,i)=>({id:id(count-i),user_id:owner,caption:'meal',name:'meal '+(count-i),status:'processing',eaten_at:at,created_at:at,post_media:[],source_post_id:null,items:[],drinks:[],last_logged_at:null})),calls:[],linkCalls:[],groupCalls:[]};
 const db=createClient('https://fixture.invalid','offline',{global:{fetch:async(input,init)=>{
  const url=new URL(input instanceof Request?input.url:String(input)),q=url.searchParams;
  if(url.pathname.endsWith('/rpc/owner_meal_link_status')){const ids=JSON.parse(init.body).p_ids;state.linkCalls.push(ids);return Response.json(ids.map(value=>({post_id:value,shared_by_link:state.rows.find(row=>row.id===value)?.shared_by_link??false})));}
  if(url.pathname.endsWith('/rpc/profile_meal_group_count_reduction')){state.groupCalls.push(url);return Response.json(0);}
  if(url.pathname.endsWith('/rest/v1/meal_group_posts')){state.groupCalls.push(url);return Response.json([]);}
  state.calls.push(url);
  if((input instanceof Request?input.method:init?.method)==='HEAD'){assert.equal(q.get('user_id'),'eq.'+owner);assert.equal(q.get('deleted_at'),'is.null');assert.equal(q.has('status'),false);return new Response(null,{headers:{'content-range':'*/'+state.rows.length}});}
  assert.ok(['/rest/v1/posts','/rest/v1/saved_meals'].includes(url.pathname),'unexpected enrichment/read '+url.pathname);
  assert.equal(q.get('user_id'),'eq.'+owner);assert.equal(q.get('order'),url.pathname.endsWith('/posts')?'eaten_at.desc,id.desc':q.has('source_post_id')?'created_at.desc':'created_at.desc,id.desc');
  let rows=[...state.rows];const boundary=q.get('or');if(boundary){const match=/id.lt.([0-9a-f-]+)/.exec(boundary);assert.ok(boundary.includes(at));rows=rows.filter(row=>row.id<match[1]);}
  if(q.has('id'))rows=rows.filter(row=>row.id===q.get('id').slice(3));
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

test('single-tile enrichment keeps explicit owner, undeleted and id filters with one-row limit',async()=>{
 const{db,state}=fixture(60);const post=await getProfileGridPost(db,owner,id(1));assert.equal(post.id,id(1));
 const query=state.calls[0].searchParams;assert.equal(query.get('id'),'eq.'+id(1));assert.equal(query.get('deleted_at'),'is.null');assert.equal(query.get('limit'),'1');assert.equal(state.calls.length,1);
 assert.equal(await getProfileGridPost(db,owner,id(999)),null);
});

test('paged owner enrichment preserves visibility/link badges and gives the poster the owner photo address for every audience (#1848)',async()=>{
 const {db,state}=fixture(3),media='33333333-3333-4333-8333-333333333333',secret='a'.repeat(32);
 for(const [i,row]of state.rows.entries()){row.visibility=['everyone','followers','only_me'][i];row.shared_by_link=true;row.post_media=[{id:media,kind:'photo',position:0,storage_path:owner+'/photo.jpg',photo_secret:secret}];}
 const page=await getProfileGrid(db,owner);
 assert.deepEqual(page.posts.map(p=>p.visibility),['everyone','followers','only_me']);assert.ok(page.posts.every(p=>p.shared_by_link));
 // #1848: the profile grid is the poster's own view, so the owner address is used even for an Everyone meal.
 assert.equal(page.posts[0].photoUrl,`/api/media/feed/${owner}/${id(3)}/${media}/sharp-v2-1080.webp`);
 for(const post of page.posts.slice(1)){assert.ok(post.photoUrl.startsWith('/api/media/feed/'));assert.equal(post.photoUrl.includes(secret),false);}
 assert.equal(state.linkCalls.length,1);assert.deepEqual(state.linkCalls[0],page.posts.map(p=>p.id));
});
test('lookahead row is never included in owner link metadata batch',async()=>{
 const {db,state}=fixture(25),page=await getProfileGrid(db,owner);assert.equal(page.posts.length,24);assert.equal(state.linkCalls[0].length,24);assert.equal(state.linkCalls[0].includes(state.rows[24].id),false);
});
test('full undeleted owner count is a head-only metadata query, including pending meals',async()=>{
 const {db,state}=fixture(37);assert.equal(await getProfileGridCount(db,owner),37);assert.equal(state.calls.length,1);assert.equal(state.linkCalls.length,0);assert.equal(state.groupCalls.length,1);assert.ok(state.groupCalls[0].pathname.endsWith('/rpc/profile_meal_group_count_reduction'),'grouped-meal reduction uses the owner RPC');
});

test('profile grid orders microsecond ties at a page boundary without dropping a row',async()=>{
 const micro='2026-12-01T12:00:00.';
 const rows=Array.from({length:26},(_,i)=>({
  id:id(26-i),user_id:owner,caption:'meal',name:'meal',status:'ready',
  eaten_at:i>=24?micro+(i===24?'000002Z':'000001Z'):at,
  created_at:at,post_media:[],source_post_id:null,items:[],drinks:[],last_logged_at:null,
 }));
 const state={rows,calls:[],linkCalls:[],groupCalls:[]};
 const db=createClient('https://fixture.invalid','offline',{global:{fetch:async(input,init)=>{
  const url=new URL(input instanceof Request?input.url:String(input)),q=url.searchParams;
  if(url.pathname.endsWith('/rpc/owner_meal_link_status'))return Response.json(JSON.parse(init.body).p_ids.map(value=>({post_id:value,shared_by_link:false})));
  if(url.pathname.endsWith('/rpc/profile_meal_group_count_reduction'))return Response.json(0);
  if(url.pathname.endsWith('/rest/v1/meal_group_posts'))return Response.json([]);
  state.calls.push(url);
  let batch=[...state.rows];
  const boundary=q.get('or');
  if(boundary){const match=/id.lt.([0-9a-f-]+)/.exec(boundary);batch=batch.filter(row=>row.id<match[1]);}
  batch.sort((a,b)=>b.eaten_at.localeCompare(a.eaten_at)||b.id.localeCompare(a.id));
  return Response.json(batch.slice(0,Number(q.get('limit'))));
 }}});
 const first=await getProfileGrid(db,owner);assert.equal(first.posts.length,24);
 const rest=await getProfileGrid(db,owner,parseCollectionCursor(first.next));
 const tied=rest.posts.filter(p=>p.id===id(1)||p.id===id(2));
 assert.equal(tied.length,2);assert.deepEqual(tied.map(p=>p.id),[id(2),id(1)]);
});

test('unavailable owner count fails visibly instead of substituting page or ready count',async()=>{
 for(const result of [{count:null,error:null},{count:-1,error:null},{count:37,error:{message:'unavailable'}}]){
  const q={select(){return q;},is(){return q;},eq(){return Promise.resolve(result);}};
  await assert.rejects(getProfileGridCount({from:()=>q},owner),/count could not be read/);
 }
});
