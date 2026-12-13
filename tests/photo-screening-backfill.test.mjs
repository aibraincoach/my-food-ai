import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as progress from '../src/lib/moderation/photo-screen-backfill.ts';
// #1689: the backfill chunk handler, with its I/O boundaries replaced. The SQL
// side is proven in photo-screening-backfill-db; the screening call is the
// same screenRemainingPhotos path as new uploads (photo-screening-worker).
const source=ts.transpileModule(fs.readFileSync(new URL('../src/lib/worker/jobs/photo_screen_backfill.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const row=(n,post=`post-${n}`)=>({media_id:`media-${n}`,post_id:post,generation:`gen-${n}`,storage_path:`user/${post}/0.jpg`});
function fixture({chunk=[],screen=async()=>{},verdict=()=>'none',deadlineAt}={}){
 const calls={admit:[],enqueue:[],screened:[]};let current=null;
 const admin={
  async rpc(name,args){
   if(name==='admit_photo_screen_backfill'){calls.admit.push(args);return{data:chunk,error:null};}
   if(name==='enqueue_photo_screen_backfill'){calls.enqueue.push(args);return{data:'next',error:null};}
   throw Error('Unexpected rpc '+name);
  },
  from(table){assert.equal(table,'post_photo_screens');return{select(){return this;},async in(key,ids){assert.equal(key,'media_id');return{data:ids.map(id=>({media_id:id,verdict:verdict(id)})),error:null};}};},
 };
 const exports={},module={exports};
 vm.runInNewContext(source,{exports,module,console:{error(){}},Date,require(name){
  if(name==='@/lib/moderation/photo-screen-backfill')return progress;
  if(name==='@/lib/worker/errors')return{ioError:(message)=>Error(message)};
  if(name==='@/lib/trace/context')return{traceContext:{getStore:()=>deadlineAt===undefined?undefined:{deadlineAt}}};
  if(name==='@/lib/trace/batch')return{withJobTraces:async(_admin,job,run)=>{assert.equal(job.id,'job');return run();}};
  if(name==='@/lib/pipeline/photo-loader')return{withJobPhotos:run=>run()};
  if(name==='@/lib/moderation/photo-screen-context')return{withBackfillScreening:async(_admin,jobId,postId,rows,run)=>{assert.equal(jobId,'job');current={postId,rows};return run();}};
  if(name==='@/lib/moderation/remaining-photos')return{screenRemainingPhotos:async()=>{calls.screened.push(current);await screen(current);}};
  throw Error('Unexpected dependency '+name);
 }});
 const handler=module.exports.default??exports.default;
 return{calls,run:(payload={})=>handler(admin,{id:'job',post_id:null,payload})};
}

test('a chunk screens each meal once, counts verdicts, and queues one paced successor',async()=>{
 const f=fixture({chunk:[row(1,'a'),row(2,'a'),row(3,'b')],verdict:id=>id==='media-3'?'violence':'none'});
 await f.run();
 assert.deepEqual(JSON.parse(JSON.stringify(f.calls.admit)),[{p_job:'job',p_limit:10,p_skip:[]}]);
 assert.deepEqual(f.calls.screened.map(m=>[m.postId,m.rows.map(r=>r.media_id)]),[['a',['media-1','media-2']],['b',['media-3']]]);
 assert.deepEqual({...f.calls.screened[0].rows[0]},{media_id:'media-1',generation:'gen-1',path:'user/a/0.jpg'});
 const [next]=f.calls.enqueue;
 assert.equal(next.p_after,'job');assert.equal(next.p_continue,true);assert.equal(next.p_delay_seconds,60);
 assert.deepEqual(next.p_payload.totals,{screened:3,failed:0,none:2,sexual:0,nudity:0,minor_sexual_or_abusive:0,violence:1,unknown:0});
});
test('running totals carry over and a rerun passes the failed photos to skip',async()=>{
 const before={progress:{totals:{screened:7,failed:1,none:7},consecutive_failures:1,skip:['media-9']}};
 const f=fixture({chunk:[row(1)],verdict:()=>'unknown'});await f.run(before);
 assert.deepEqual(f.calls.admit[0].p_skip,['media-9']);
 const {p_payload}=f.calls.enqueue[0];
 assert.equal(p_payload.totals.screened,8);assert.equal(p_payload.totals.unknown,1);assert.equal(p_payload.totals.failed,1);assert.equal(p_payload.consecutive_failures,0);
});
test('three meals failing in a row stop the run without a successor',async()=>{
 const f=fixture({chunk:[row(1),row(2),row(3),row(4)],screen:async()=>{throw Error('model down');}});
 await f.run();
 assert.equal(f.calls.screened.length,3,'The fourth meal is not attempted');
 const [last]=f.calls.enqueue;
 assert.equal(last.p_continue,false);assert.equal(last.p_payload.stopped,'consecutive_model_failures');
 assert.equal(last.p_payload.totals.failed,3);assert.deepEqual(last.p_payload.skip,['media-1','media-2','media-3']);
});
test('a success between failures resets the count; a photo left pending counts as failed and is skipped',async()=>{
 const f=fixture({chunk:[row(1),row(2),row(3)],screen:async m=>{if(m.postId==='post-1')throw Error('model down');},verdict:id=>id==='media-3'?'pending':'none'});
 await f.run({progress:{consecutive_failures:1}});
 const {p_payload,p_continue}=f.calls.enqueue[0];
 assert.equal(p_continue,true);assert.equal(p_payload.consecutive_failures,1);
 assert.deepEqual(p_payload.skip,['media-1','media-3']);assert.equal(p_payload.totals.failed,2);assert.equal(p_payload.totals.screened,1);
});
test('an empty chunk finishes the run',async()=>{
 const f=fixture();await f.run();
 assert.equal(f.calls.screened.length,0);assert.equal(f.calls.enqueue[0].p_continue,false);assert.equal(f.calls.enqueue[0].p_payload.finished,true);
});
test('near the worker deadline remaining meals stay pending for the successor',async()=>{
 const f=fixture({chunk:[row(1),row(2)],deadlineAt:Date.now()+30_000});await f.run();
 assert.equal(f.calls.screened.length,0);
 const [next]=f.calls.enqueue;assert.equal(next.p_continue,true);assert.equal(next.p_payload.finished,undefined);assert.equal(next.p_payload.totals.failed,0);
});
test('progress payloads are read defensively',()=>{
 assert.deepEqual(progress.readBackfillProgress(null),progress.emptyBackfillProgress());
 const read=progress.readBackfillProgress({progress:{totals:{screened:-1,none:'2',violence:2},consecutive_failures:2.5,skip:['a',7]}});
 assert.equal(read.totals.screened,0);assert.equal(read.totals.none,0);assert.equal(read.totals.violence,2);assert.equal(read.consecutive_failures,0);assert.deepEqual(read.skip,['a']);
});
