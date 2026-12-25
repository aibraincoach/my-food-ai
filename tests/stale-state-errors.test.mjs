import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import {ioError,isRetriable,isSupersededJobError} from '../src/lib/worker/errors.ts';
import {drainOnce} from '../src/lib/worker/drain.ts';

test('application code has one non-retrying stale-state code',()=>{
 const visit=dir=>fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?visit(path.join(dir,e.name)):[path.join(dir,e.name)]);
 const failures=visit(new URL('../src',import.meta.url).pathname).filter(f=>/\.[cm]?[jt]sx?$/.test(f)&&/['"]40001['"]/.test(fs.readFileSync(f,'utf8')));
 assert.deepEqual(failures,[]);
});

test('stale state never retries; only loss of job ownership is superseded',()=>{
 for(const message of ['Not-eaten job no longer owns this meal','Photo job no longer owns meal','Rebuild no longer owns meal']){
  const e=ioError('Persistence refused',{code:'PT409',message},409);
  assert.equal(isRetriable(e),false);assert.equal(isSupersededJobError(e),true);
  assert.equal(isRetriable(Object.assign(new Error('wrapper',{cause:e}),{status:503})),false);
 }
 for(const message of ['Meal items changed during the not-eaten estimate','Correction progress changed during the model call','Product changed']){
  const e=ioError('Persistence refused',{code:'PT409',message},409);
  assert.equal(isRetriable(e),false);assert.equal(isSupersededJobError(e),false);
 }
 assert.equal(isSupersededJobError(ioError('x',{code:'22023',message:'Not-eaten job no longer owns this meal'},400)),false);
});

for(const [message,superseded] of [['Not-eaten job no longer owns this meal',true],['Meal items changed during the not-eaten estimate',false]]){
 test('worker calls stale operation once and '+(superseded?'finishes superseded work':'records a visible failure'),async()=>{
  let calls=0;const rpc=[],updates=[];
  const job={id:'old-job',kind:'remainder',post_id:'meal',attempts:1};
  const admin={rpc:(name,args)=>{if(name==='anonymous_model_identity')return{abortSignal:async()=>({data:false,error:null})};rpc.push({name,args});return name==='claim_owned_job'?{data:job,error:null}:{data:true,error:null};},from:table=>({update:values=>({eq:async(key,id)=>{updates.push({table,values,key,id});return{error:null};}})})};
  const handlers={remainder:async()=>{calls++;throw ioError('Persistence refused',{code:'PT409',message},409);}};
  const result=await drainOnce(admin,handlers);
  assert.equal(calls,1);assert.equal(result.failed,!superseded);assert.equal(result.processed,1);
  if(superseded){assert.deepEqual(rpc.map(x=>x.name),['claim_owned_job','finish_job']);assert.deepEqual(rpc[1].args,{p_job_id:'old-job',p_attempt:1,p_superseded:true,p_note:null});assert.equal(updates.length,0);}
  else{assert.equal(updates.length,0);assert.deepEqual(rpc.map(x=>x.name),['claim_owned_job','fail_job']);assert.equal(rpc[1].args.p_retriable,false);assert.equal(rpc[1].args.p_attempt,1);}
 });
}

test('disposable replay repairs applied functions before pending writers',async()=>{
 const {migrationOrder}=await import('../scripts/lib/migration-order.mjs');
 const names=['0087_records.sql','0077_freeze.sql','0089_repair.sql','0084_comments.sql','0088_caffeine.sql','0082_zones.sql'];
 const ordered=migrationOrder(names);assert.ok(ordered.indexOf('0089_repair.sql')>ordered.indexOf('0077_freeze.sql'));assert.ok(ordered.indexOf('0089_repair.sql')<ordered.indexOf('0082_zones.sql'));assert.ok(ordered.indexOf('0089_repair.sql')<ordered.indexOf('0087_records.sql'));assert.deepEqual(new Set(ordered),new Set(names));
});
