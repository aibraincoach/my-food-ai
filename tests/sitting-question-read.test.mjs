import test from 'node:test';import assert from 'node:assert/strict';
import {createClient} from '@supabase/supabase-js';
import {filterQuestionFromSitting} from '../src/lib/pipeline/sitting-question-read.ts';
const question={question:'Did you eat the fries?',short:'Clarification needed',options:['burger','fries']};
const current={postId:'burger-post',userId:'owner-a',eatenAt:'2026-12-02T12:08:00Z',namedFoods:['burger']};
function db(posts=[{id:'fries-post',caption:'French fries'}],items=[{name:'Fries'}]){
 const calls=[];const client=createClient('http://127.0.0.1:9','offline',{auth:{persistSession:false},global:{fetch:async input=>{const u=new URL(input);calls.push(u);assert.equal(u.hostname,'127.0.0.1');const limit=Number(u.searchParams.get('limit')??1000),offset=Number(u.searchParams.get('offset')??0);
   const rows=u.pathname.endsWith('/posts')?posts:typeof items==='function'?items(u):items;
   if(rows instanceof Response)return rows;
   return Response.json(rows.slice(offset,offset+limit));}}});return{client,calls};
}
test('owner/date/deletion/current-post filters are sent before reading sitting foods',async()=>{
 const h=db();assert.equal(await filterQuestionFromSitting(h.client,current,question),null);
 const q=h.calls[0].searchParams;assert.equal(q.get('user_id'),'eq.owner-a');assert.equal(q.get('id'),'neq.burger-post');assert.equal(q.get('deleted_at'),'is.null');assert.equal(q.get('select'),'id');assert.equal(q.get('limit'),'201');assert.match(q.get('order'),/^eaten_at[.]asc/);assert.deepEqual(q.getAll('eaten_at'),['gte.2026-12-02T11:23:00.000Z','lte.2026-12-02T12:53:00.000Z']);
 const items=h.calls[1];assert.ok(items.pathname.endsWith('/current_post_items'));assert.equal(items.searchParams.get('post_id'),'in.(fries-post)');
});
test('current item names also establish an already logged food; no other owner read',async()=>{
 const h=db([{id:'other-post',caption:'Lunch'}],[{name:'Fries'}]);assert.equal(await filterQuestionFromSitting(h.client,current,question),null);assert.equal(h.calls.length,2);
});
test('empty sitting and unknown food keep question; no-food/no-question read nothing',async()=>{
 const empty=db([]);assert.equal(await filterQuestionFromSitting(empty.client,current,question),question);assert.equal(empty.calls.length,1);
 const unknown=db();const milkshake={...question,options:['burger','milkshake']};assert.equal(await filterQuestionFromSitting(unknown.client,current,milkshake),milkshake);
 const noRead=db();const noFood={...question,short:'No food found'};assert.equal(await filterQuestionFromSitting(noRead.client,current,noFood),noFood);assert.equal(await filterQuestionFromSitting(noRead.client,current,null),null);assert.equal(noRead.calls.length,0);
});


test('captions and compound items do not substitute for an analysed whole food',async()=>{
 for(const [food,item] of [['fries','French fries'],['milk','coconut milk'],['rice','rice cake']]){
  const q={...question,options:['burger',food]},post={id:'another',caption:'no '+food+' today'};
  for(const items of [[],[{name:item}]]){
   const h=db([post],items);
   assert.equal(await filterQuestionFromSitting(h.client,current,q),q);
  }
 }
});

const postRows=count=>Array.from({length:count},(_,index)=>({id:'post-'+index}));
const itemRows=count=>Array.from({length:count},(_,index)=>({name:index===count-1?'Fries':'Other food'}));

test('over-limit meals keep the question without requesting item evidence',async()=>{
 const h=db(postRows(250));
 assert.equal(await filterQuestionFromSitting(h.client,current,question),question);
 assert.equal(h.calls.length,1);
});

test('item evidence is read in bounded owner-post ID batches',async()=>{
 const h=db(postRows(150));
 assert.equal(await filterQuestionFromSitting(h.client,current,question),null);
 const batches=h.calls.slice(1).map(url=>url.searchParams.get('post_id').slice(4,-1).split(','));
 assert.deepEqual(batches.map(batch=>batch.length),[100,50]);
 assert.deepEqual(batches.flat(),postRows(150).map(row=>row.id));
});

test('item paging reads beyond the first page and retains deterministic ordering',async()=>{
 const h=db(postRows(1),itemRows(1002));
 assert.equal(await filterQuestionFromSitting(h.client,current,question),null);
 const pages=h.calls.slice(1);
 assert.deepEqual(pages.map(url=>url.searchParams.get('offset')),['0','1000']);
 assert.ok(pages.every(url=>url.searchParams.get('limit')==='1000' && url.searchParams.get('order')==='post_id.asc,id.asc'));
});

test('the item sentinel keeps the question above the cap even when an early match exists',async()=>{
 for(const count of [5000,5001]){
  const rows=itemRows(count);
  rows[0]={name:'Fries'};
  const h=db(postRows(1),rows);
  assert.equal(await filterQuestionFromSitting(h.client,current,question),count===5000?null:question);
  assert.equal(h.calls.at(-1).searchParams.get('offset'),'5000');
  assert.equal(h.calls.at(-1).searchParams.get('limit'),'1');
 }
});

test('a second item batch failure reaches the caller through ioError',async()=>{
 const h=db(postRows(150),url=>url.searchParams.get('post_id').includes('post-100,')
   ? Response.json({message:'test second batch failure'},{status:400})
   : [{name:'Fries'}]);
 await assert.rejects(filterQuestionFromSitting(h.client,current,question),error=>error.status===400 && /Same-sitting foods/.test(error.message));
 assert.equal(h.calls.length,3);
});
