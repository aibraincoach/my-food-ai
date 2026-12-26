// #1903: the storage copies of a meal's photos are made beside the analysis, not before it.
import test from 'node:test';
import assert from 'node:assert/strict';
import {setTimeout as wait} from 'node:timers/promises';
import {runJob} from '../src/lib/worker/handlers.ts';
import {ensureMirroredPostPhotos} from '../src/lib/pipeline/photo-mirror.ts';
import {persistAnalysis} from '../src/lib/pipeline/persist.ts';
import {isRetriable} from '../src/lib/worker/errors.ts';
const post='22222222-2222-4222-8222-222222222222';
// The first read of the copy step stands in for the whole step: it answers when the test says so.
async function withCopies(run){
 const previous=process.env.MEDIA_WRITE_MODE;process.env.MEDIA_WRITE_MODE='dual';
 let release,fail,reads=0;const step=new Promise((resolve,reject)=>{release=()=>resolve({data:[],error:null,status:200});fail=()=>resolve({data:null,error:{message:'copies unavailable'},status:503});});
 const q={select:()=>q,eq:()=>q,order:()=>q,limit:()=>q,then:(a,b)=>step.then(a,b)};
 const admin={from(table){assert.equal(table,'post_media');reads++;return q;},rpc(name){assert.equal(name,'anonymous_model_identity');return{abortSignal:async()=>({data:false,error:null})};}};
 try{await run({admin,release,fail,reads:()=>reads});}finally{release();if(previous===undefined)delete process.env.MEDIA_WRITE_MODE;else process.env.MEDIA_WRITE_MODE=previous;}
}
const job=kind=>({id:'job',kind,post_id:post,payload:{},error:null});
for(const kind of ['analyze','correct','recompute','remainder','card_backfill'])test(`${kind} starts while the copies are still being made, and ends only after them`,()=>withCopies(async({admin,release,reads})=>{
 let started=false,ended=false;const run=runJob(admin,job(kind),{[kind]:async()=>{started=true;}}).then(()=>{ended=true;});
 await wait(30);assert.equal(started,true);assert.equal(ended,false,'a meal that stops at a question still waits for its copies');
 release();await run;assert.equal(reads(),1);
}));
test('a failed copy fails the job so that it is tried again, whatever the job did meanwhile',()=>withCopies(async({admin,fail})=>{
 let saved=false;const run=runJob(admin,job('analyze'),{analyze:async()=>{await wait(20);saved=true;}});
 fail();await assert.rejects(run,error=>isRetriable(error));assert.equal(saved,true);
}));
test('waiting for the copies inside the job joins the step already running',()=>withCopies(async({admin,release,reads})=>{
 let ready=false;const run=runJob(admin,job('analyze'),{analyze:async()=>{await ensureMirroredPostPhotos(admin,post);ready=true;}});
 await wait(30);assert.equal(ready,false,'a meal is not ready before its copies');release();await run;assert.equal(ready,true);assert.equal(reads(),1);
}));
test('when the analysis fails, its own error counts and the copies are not left running',()=>withCopies(async({admin,release})=>{
 let ended=false;const run=runJob(admin,job('analyze'),{analyze:async()=>{throw Error('analysis failed');}}).catch(error=>{ended=true;return error;});
 await wait(30);assert.equal(ended,false);release();assert.equal((await run).message,'analysis failed');
}));
for(const [name,needsInput,copied,wanted] of [['a ready meal is saved only after its copies',null,true,['persist_analysis_with_facts']],
 ['a failed copy still saves the paid analysis, unpublished',null,false,['persist_analysis_unpublished']]])test(name,()=>withCopies(async({admin,release,fail})=>{
 const saves=[],meal={select:()=>meal,eq:()=>meal,abortSignal:()=>meal,single:async()=>({data:{caption:'',author_locale:'en'},error:null,status:200})};
 const db={from:table=>table==='posts'?meal:admin.from(table),rpc(rpc,args){if(rpc==='write_pending_names')return Promise.resolve({data:true,error:null});if(!rpc.startsWith('persist_'))return admin.rpc(rpc,args);saves.push(rpc);
  return Promise.resolve(copied?{data:null,error:{message:'stop here'},status:400}:{data:false,error:null,status:200});}};
 const named={postId:post,regions:[],captionOnly:[],needsInput,summary:'',captionScale:1};
 const run=runJob(db,job('analyze'),{analyze:async()=>persistAnalysis(db,named,undefined,'job')}).then(()=>null,error=>error);
 await wait(30);assert.deepEqual(saves,[],'nothing is saved while the copies are being made');
 if(copied)release();else fail();
 const error=await run;assert.deepEqual(saves,wanted);assert.ok(error);if(!copied)assert.ok(isRetriable(error),'the job is tried again');
}));
