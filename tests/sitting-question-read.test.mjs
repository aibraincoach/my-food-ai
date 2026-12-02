import test from 'node:test';import assert from 'node:assert/strict';
import {createClient} from '@supabase/supabase-js';
import {filterQuestionFromSitting} from '../src/lib/pipeline/sitting-question-read.ts';
const question={question:'Did you eat the fries?',short:'Clarification needed',options:['burger','fries']};
const current={postId:'burger-post',userId:'owner-a',eatenAt:'2026-12-02T12:08:00Z',namedFoods:['burger']};
function db(posts=[{id:'fries-post',caption:'French fries'}],items=[]){
 const calls=[];const client=createClient('http://127.0.0.1:9','offline',{auth:{persistSession:false},global:{fetch:async input=>{const u=new URL(input);calls.push(u);assert.equal(u.hostname,'127.0.0.1');return new Response(JSON.stringify(u.pathname.endsWith('/posts')?posts:items),{headers:{'content-type':'application/json'}});}}});return{client,calls};
}
test('owner/date/deletion/current-post filters are sent before reading sitting foods',async()=>{
 const h=db();assert.equal(await filterQuestionFromSitting(h.client,current,question),null);
 const q=h.calls[0].searchParams;assert.equal(q.get('user_id'),'eq.owner-a');assert.equal(q.get('id'),'neq.burger-post');assert.equal(q.get('deleted_at'),'is.null');assert.deepEqual(q.getAll('eaten_at'),['gte.2026-12-02T11:23:00.000Z','lte.2026-12-02T12:53:00.000Z']);
 const items=h.calls[1];assert.ok(items.pathname.endsWith('/current_post_items'));assert.equal(items.searchParams.get('post_id'),'in.(fries-post)');
});
test('current item names also establish an already logged food; no other owner read',async()=>{
 const h=db([{id:'other-post',caption:'Lunch'}],[{name:'French fries'}]);assert.equal(await filterQuestionFromSitting(h.client,current,question),null);assert.equal(h.calls.length,2);
});
test('empty sitting and unknown food keep question; no-food/no-question read nothing',async()=>{
 const empty=db([]);assert.equal(await filterQuestionFromSitting(empty.client,current,question),question);assert.equal(empty.calls.length,1);
 const unknown=db();const milkshake={...question,options:['burger','milkshake']};assert.equal(await filterQuestionFromSitting(unknown.client,current,milkshake),milkshake);
 const noRead=db();const noFood={...question,short:'No food found'};assert.equal(await filterQuestionFromSitting(noRead.client,current,noFood),noFood);assert.equal(await filterQuestionFromSitting(noRead.client,current,null),null);assert.equal(noRead.calls.length,0);
});
