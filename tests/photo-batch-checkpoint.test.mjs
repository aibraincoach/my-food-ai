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
