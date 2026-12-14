import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as progress from '../src/lib/moderation/photo-screen-backfill.ts';
import * as safety from '../src/lib/moderation/photo-safety.ts';
// #1689: the backfill chunk handler, with its I/O boundaries replaced. The SQL
// side (including retry-then-hold for 'unknown') is proven in
// photo-screening-backfill-db; the screening call is the same
// screenRemainingPhotos path as new uploads (photo-screening-worker).
const source=ts.transpileModule(fs.readFileSync(new URL('../src/lib/worker/jobs/photo_screen_backfill.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
// Media ids are uuid-shaped: progress keeps only valid ids in its skip list.
const media=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const row=(n,post=`post-${n}`)=>({media_id:media(n),post_id:post,generation:`gen-${n}`,storage_path:`user/${post}/0.jpg`});
const plain=value=>JSON.parse(JSON.stringify(value));
// `answer(meal, attempt)` returns {raw model answer} or {skip} or throws.
// Like 0143: a backfill photo's first 'unknown' stays pending with one count.
function fixture({chunk=[],answer=()=>({raw:'none'}),deadlineAt,readFails=()=>false}={}){
 const calls={admit:[],enqueue:[],screened:[]},state=new Map(),attempts=new Map();let current=null;
 const admin={
  async rpc(name,args){
   if(name==='admit_photo_screen_backfill'){calls.admit.push(args);return{data:chunk,error:null};}
   if(name==='enqueue_photo_screen_backfill'){calls.enqueue.push(args);return{data:'next',error:null};}
   throw Error('Unexpected rpc '+name);
  },
  from(table){assert.equal(table,'post_photo_screens');return{select(columns){assert.equal(columns,'media_id,verdict,backfill_unknowns');return this;},
   async in(key,ids){assert.equal(key,'media_id');if(readFails(ids))return{data:null,error:{message:'down'},status:503};return{data:ids.map(id=>({media_id:id,...(state.get(id)??{verdict:'pending',backfill_unknowns:0})})),error:null};}};},
 };
 const exports={},loaded={exports};
 vm.runInNewContext(source,{exports,module:loaded,console:{error(){}},Date,require(name){
  if(name==='@/lib/moderation/photo-screen-backfill')return progress;
  if(name==='@/lib/moderation/photo-safety')return safety;
  if(name==='@/lib/worker/errors')return{ioError:(message)=>Error(message)};
  if(name==='@/lib/trace/context')return{traceContext:{getStore:()=>deadlineAt===undefined?undefined:{deadlineAt}}};
  if(name==='@/lib/trace/batch')return{withJobTraces:async(_admin,job,run)=>{assert.equal(job.id,'job');return run();}};
  if(name==='@/lib/pipeline/photo-loader')return{withJobPhotos:run=>run()};
  if(name==='@/lib/moderation/photo-screen-context')return{withBackfillScreening:async(_admin,jobId,postId,rows,run)=>{
   assert.equal(jobId,'job');const answers=[];current={postId,rows:rows.map(r=>({...r})),answers};await run();return{answers};}};
  if(name==='@/lib/moderation/remaining-photos')return{screenRemainingPhotos:async()=>{
   calls.screened.push(current);const attempt=(attempts.get(current.postId)??0)+1;attempts.set(current.postId,attempt);
   const result=answer(current.postId,attempt);if(result.skip)return;current.answers.push(result.raw);
   const verdict=safety.readPhotoSafety(result.raw);
   for(const r of current.rows){const before=state.get(r.media_id)??{verdict:'pending',backfill_unknowns:0};
    state.set(r.media_id,verdict==='unknown'&&before.backfill_unknowns===0?{verdict:'pending',backfill_unknowns:1}:{verdict,backfill_unknowns:verdict==='unknown'?1:before.backfill_unknowns});}
  }};
  throw Error('Unexpected dependency '+name);
 }});
 const handler=loaded.exports.default??exports.default;
 return{calls,run:(payload={})=>handler(admin,{id:'job',post_id:null,payload})};
}

test('a chunk screens each meal once, counts verdicts, and queues one paced successor',async()=>{
 const f=fixture({chunk:[row(1,'a'),row(2,'a'),row(3,'b')],answer:post=>({raw:post==='b'?'violence':'none'})});
 await f.run();
 assert.deepEqual(plain(f.calls.admit),[{p_job:'job',p_limit:10,p_skip:[]}]);
 assert.deepEqual(f.calls.screened.map(m=>[m.postId,m.rows.map(r=>r.media_id)]),[['a',['00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002']],['b',['00000000-0000-4000-8000-000000000003']]]);
 assert.deepEqual(plain(f.calls.screened[0].rows[0]),{media_id:'00000000-0000-4000-8000-000000000001',generation:'gen-1',path:'user/a/0.jpg'});
 const [next]=f.calls.enqueue;
 assert.equal(next.p_after,'job');assert.equal(next.p_continue,true);assert.equal(next.p_delay_seconds,60);
 assert.deepEqual(plain(next.p_payload.totals),{screened:3,failed:0,none:2,sexual:0,nudity:0,minor_sexual_or_abusive:0,violence:1,unknown:0});
});
// Perplexity (f1e0b1b6): a malformed id would break the uuid[] cast on every retry.
test('a malformed skip id is dropped before it reaches the database',async()=>{
 const f=fixture();await f.run({progress:{totals:{},consecutive_failures:0,skip:[media(9),'media-9',42,'not-a-uuid']}});
 assert.deepEqual(plain(f.calls.admit[0].p_skip),[media(9)]);
});
test('running totals carry over and a rerun passes the failed photos to skip',async()=>{
 const before={progress:{totals:{screened:7,failed:1,none:7},consecutive_failures:1,skip:['00000000-0000-4000-8000-000000000009']}};
 const f=fixture({chunk:[row(1)]});await f.run(before);
 assert.deepEqual(plain(f.calls.admit[0].p_skip),['00000000-0000-4000-8000-000000000009']);
 const {p_payload}=f.calls.enqueue[0];
 assert.equal(p_payload.totals.screened,8);assert.equal(p_payload.totals.none,8);assert.equal(p_payload.totals.failed,1);assert.equal(p_payload.consecutive_failures,0);
});
test('a first unknown is retried once at the end of the chunk; a clear retry does not hold',async()=>{
 const f=fixture({chunk:[row(1),row(2)],answer:(post,attempt)=>({raw:post==='post-1'&&attempt===1?'unknown':'none'})});
 await f.run();
 assert.deepEqual(f.calls.screened.map(m=>m.postId),['post-1','post-2','post-1'],'Retry comes after the rest of the chunk');
 const {p_payload,p_continue}=f.calls.enqueue[0];
 assert.equal(p_continue,true);assert.equal(p_payload.totals.none,2);assert.equal(p_payload.totals.unknown,0);assert.equal(p_payload.totals.failed,0);
});
test('a second unknown holds and is counted as held-unknown',async()=>{
 const f=fixture({chunk:[row(1),row(2)],answer:post=>({raw:post==='post-1'?'unknown':'none'})});
 await f.run();
 assert.equal(f.calls.screened.length,3);
 const {p_payload,p_continue}=f.calls.enqueue[0];
 assert.equal(p_continue,true,'One held-unknown does not trip the breaker');assert.equal(p_payload.totals.unknown,1);assert.equal(p_payload.totals.screened,2);
});
test('breaker: more than two held-unknown photos in a chunk stop the run after it',async()=>{
 const f=fixture({chunk:[row(1),row(2),row(3),row(4)],answer:post=>({raw:post==='post-4'?'none':'unknown'})});
 await f.run();
 const {p_payload,p_continue}=f.calls.enqueue[0];
 assert.equal(p_continue,false);assert.equal(p_payload.stopped,'unknown_circuit_breaker');assert.equal(p_payload.totals.unknown,3);
});
test('breaker: two held-unknown photos in a chunk do not stop the run',async()=>{
 const f=fixture({chunk:[row(1),row(2),row(3)],answer:post=>({raw:post==='post-3'?'none':'unknown'})});
 await f.run();
 assert.equal(f.calls.enqueue[0].p_continue,true);assert.equal(f.calls.enqueue[0].p_payload.totals.unknown,2);
});
for(const raw of [undefined,'maybe',{}])test(`breaker: an unreadable model answer (${JSON.stringify(raw)}) stops the run`,async()=>{
 const f=fixture({chunk:[row(1),row(2)],answer:post=>({raw:post==='post-1'?raw:'none'})});
 await f.run();
 assert.deepEqual(f.calls.screened.map(m=>m.postId),['post-1'],'Nothing more is screened once it trips');
 const {p_payload,p_continue}=f.calls.enqueue[0];
 assert.equal(p_continue,false);assert.equal(p_payload.stopped,'unreadable_model_answer');
});
test('three failed calls in a row stop the run without a successor',async()=>{
 const f=fixture({chunk:[row(1),row(2),row(3),row(4)],answer:()=>{throw Error('model down');}});
 await f.run();
 assert.equal(f.calls.screened.length,3,'The fourth meal is not attempted');
 const [last]=f.calls.enqueue;
 assert.equal(last.p_continue,false);assert.equal(last.p_payload.stopped,'consecutive_model_failures');
 assert.equal(last.p_payload.totals.failed,3);assert.deepEqual(plain(last.p_payload.skip),['00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000003']);
});
test('a success between failures resets the count; a photo the call left undecided counts as failed and is skipped',async()=>{
 const f=fixture({chunk:[row(1),row(2),row(3)],answer:post=>{if(post==='post-1')throw Error('model down');return post==='post-3'?{skip:true}:{raw:'none'};}});
 await f.run({progress:{consecutive_failures:1}});
 const {p_payload,p_continue}=f.calls.enqueue[0];
 assert.equal(p_continue,true);assert.equal(p_payload.consecutive_failures,1);
 assert.deepEqual(plain(p_payload.skip),['00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000003']);assert.equal(p_payload.totals.failed,2);assert.equal(p_payload.totals.screened,1);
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
 const read=progress.readBackfillProgress({progress:{totals:{screened:-1,none:'2',violence:2},consecutive_failures:2.5,skip:['a',7,media(4)]}});
 assert.equal(read.totals.screened,0);assert.equal(read.totals.none,0);assert.equal(read.totals.violence,2);assert.equal(read.consecutive_failures,0);assert.deepEqual(read.skip,[media(4)]);
});

test('a model answer reaches the breaker even when its bytes match no chosen photo (Perplexity, 00048613)',async()=>{
 const {withBackfillScreening,recordScreenedPhotoInputs}=await import('../src/lib/moderation/photo-screen-context.ts');
 let rpcs=0;const admin={rpc:async()=>{rpcs++;return {data:true,error:null,status:200};}};
 const {answers}=await withBackfillScreening(admin,'job','post',[{media_id:'m',generation:'g',path:'u/p/0.jpg'}],async()=>{await recordScreenedPhotoInputs(['f'.repeat(64)],'not json');});
 assert.deepEqual(answers,['not json']);assert.equal(rpcs,0,'Nothing is recorded for unmatched bytes');
});
test('a run stops before its skip list would drop a failed photo, even when failures alternate with successes',()=>{
 const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
 const before={...progress.emptyBackfillProgress(),skip:Array.from({length:199},(_,i)=>id(i+1))};
 const ok={ids:[id(900)],threw:false,verdicts:['none'],failed:[],unreadable:false};
 const fail=n=>({ids:[id(n)],threw:true,verdicts:[],failed:[],unreadable:false});
 const at200=progress.foldBackfillChunk(before,[fail(200),ok],10);
 assert.equal(at200.stopped,undefined);assert.equal(at200.skip.length,200);
 const next=progress.foldBackfillChunk(at200,[ok,fail(201),ok],10);
 assert.equal(next.stopped,'too_many_failed_photos');
 assert.equal(next.skip.length,200);assert.equal(next.skip.includes(id(201)),true);
});
test('a failed verdict readback counts the meal as failed and the run goes on',async()=>{
 const f=fixture({chunk:[row(1),row(2)],readFails:ids=>ids.includes(media(1))});
 await f.run();
 const [next]=f.calls.enqueue;
 assert.equal(next.p_continue,true,'the run keeps its successor');
 assert.deepEqual(plain(next.p_payload.skip),[media(1)]);assert.equal(next.p_payload.totals.failed,1);assert.equal(next.p_payload.totals.screened,1);
});
test('the chunk that fills the skip list still counts its verdicts',()=>{
 const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
 const before={...progress.emptyBackfillProgress(),skip:Array.from({length:200},(_,i)=>id(i+1))};
 const next=progress.foldBackfillChunk(before,[{ids:[id(300),id(301)],threw:false,verdicts:['none'],failed:[id(301)],unreadable:false}],10);
 assert.equal(next.stopped,'too_many_failed_photos');assert.equal(next.totals.screened,1);assert.equal(next.totals.none,1);
});
test('start carries the last run\'s skip list; start --retry-failed starts clean',async()=>{
 const tool=await import('../tools/photo-screen-backfill.mjs');
 const sql=[];const call=(text,readOnly)=>{sql.push([text,readOnly]);return{queued:'job'};};
 tool.run('start',call);tool.run('start',call,['--retry-failed']);
 assert.match(sql[0][0],/jsonb_build_object\('skip',coalesce\(\(select payload->'result'->'skip' from public\.jobs/);
 assert.match(sql[0][0],/jsonb_typeof\(payload->'result'->'skip'\)='array'/,'a stale-closed result without skip is passed over');
 assert.equal(sql[0][1],false);
 assert.match(sql[1][0],/enqueue_photo_screen_backfill\(null,'\{\}'::jsonb,true,0\)/);
 assert.throws(()=>tool.run('start',call,['--other']),/Usage/);
});
test('status tells the operator a full skip list needs start --retry-failed (Perplexity item 4)',async()=>{
 const tool=await import('../tools/photo-screen-backfill.mjs');
 const status=last=>tool.run('status',()=>({counts:{remaining:3},last}));
 assert.match(status({stopped:'too_many_failed_photos',skip:[]}).next,/start --retry-failed/);
 for(const last of [null,{stopped:'consecutive_model_failures'},{finished:true}])assert.equal(Object.hasOwn(status(last),'next'),false);
});
