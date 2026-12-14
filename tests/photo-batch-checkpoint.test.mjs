import assert from 'node:assert/strict';
import test from 'node:test';
import {foodForPhoto,photoCheckpointHarness} from './fixtures/photo-checkpoint-harness.mjs';

test('100 photos resume from the first unfinished batch across worker deadlines', async () => {
  const photos=Array.from({length:100},(_,index)=>'photo-'+(index+1));
  const initial={food_photo_ids:photos.slice(0,8),rows:photos.slice(0,8).map(foodForPhoto)};
  let checkpoint,commits=0;
  const db={async rpc(name,args){
    assert.equal(name,'save_food_photo_checkpoint');
    checkpoint=JSON.parse(JSON.stringify(args.p_checkpoint));
    commits++;
    return {data:true,error:null};
  }};
  await photoCheckpointHarness(photos,initial).run(db,'meal',
    ()=>({id:'job',started_at:new Date().toISOString(),payload:{food_photo_checkpoint:checkpoint}}),
    async()=>{});
  assert.equal(commits,12,'One durable checkpoint per completed batch');
});

test('a later question retains the completed photo batch while the answer and remaining photos are processed',async()=>{
 const photos=Array.from({length:25},(_,index)=>'photo-'+(index+1));
 const initial={food_photo_ids:photos.slice(0,8),rows:photos.slice(0,8).map(foodForPhoto)};
 const harness=photoCheckpointHarness(photos,initial,{askAbout:photos[16]});
 const checkpoints=[];
 const db={async rpc(name,args){
  assert.equal(name,'save_food_photo_checkpoint');
  checkpoints.push(args.p_checkpoint);
  return {data:true,error:null};
 }};
 const first=await harness.append(db,'meal',{id:'initial-job',started_at:'2026-12-13T12:00:00Z',payload:{}});
 assert.equal(first.question.question,'What is in this batch?');
 assert.equal(first.questionBase.rows.length,16);
 assert.deepEqual([...first.questionPhotoIds],photos.slice(16,24));
 assert.equal(checkpoints.length,1);
 // The first job is terminal; only the question's provisional base crosses into the answer claim.
 const progress=JSON.parse(JSON.stringify(first.questionBase));
 const answer=await harness.answer(db,'meal',{id:'answer-job',started_at:'2026-12-13T12:05:00Z',payload:{}},{
  base:progress,foodIds:photos,questionPhotoIds:first.questionPhotoIds,history:[],priorAnswers:[],
  pending:[{id:'owner-reply',author:'user',body:'That batch was soup.',created_at:'2026-12-13T12:04:00Z'}],
 });
 assert.equal(answer.question,null);
 assert.equal(answer.base.rows.length,25);
 assert.equal(answer.base.rows.reduce((total,row)=>total+row.nutrition.calories,0),25);
 assert.deepEqual([...answer.base.food_photo_ids],[...photos].sort());
 assert.deepEqual([...answer.base.photo_answer_ids],['owner-reply']);
 assert.equal(harness.seen.size,25,'Completed and answered photo inputs were not analyzed again');
});
