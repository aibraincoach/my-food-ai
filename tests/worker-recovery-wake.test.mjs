import test from 'node:test';
import assert from 'node:assert/strict';
import { queueTick } from '../src/lib/queue/tick.ts';
import { runWorker } from '../src/lib/worker/drain.ts';

test('a lone abandoned running job can acquire a recovery worker', async () => {
  const calls=[];
  const admin={
    from(table){assert.equal(table,'jobs');return {select(){return this;},lte(column){assert.equal(column,'run_after');return this;},eq(column,value){assert.equal(column,'status');return Promise.resolve({count:value==='running'?1:0});}};},
    async rpc(name){calls.push(name);assert.equal(name,'try_acquire_worker_lease');return {data:true,error:null};},
  };
  assert.deepEqual(await queueTick(admin,'recovery'),{queued:0,running:1,traffic:'low',started:true});
  assert.deepEqual(calls,['try_acquire_worker_lease']);
});

test('a round with due but unclaimable work makes no self-tick', async () => {
  const original=globalThis.setTimeout;const waits=[];let ticks=0;
  globalThis.setTimeout=(callback,delay)=>{waits.push(delay);callback();return 0;};
  try {
    const admin={async rpc(name){
      if(name==='claim_owned_job')return {data:null,error:null};
      if(name==='release_worker_lease')return {error:null};
      if(name==='next_worker_wake')return {data:new Date(Date.now()+360_000).toISOString(),error:null};
      throw new Error(`unexpected RPC ${name}`);
    }};
    await runWorker(admin,'recovery',async()=>{ticks++;});
    assert.deepEqual(waits,[]);assert.equal(ticks,0);
    admin.rpc=async name=>{assert.ok(['claim_owned_job','release_worker_lease','next_worker_wake'].includes(name));return {data:null,error:null};};
    await runWorker(admin,'empty',async()=>{ticks++;});
    assert.equal(ticks,0,'empty queue does not keep waking');
  } finally {globalThis.setTimeout=original;}
});

test('a queued job that is not due yet does not wake the worker', async () => {
  const calls=[];
  // The stand-in holds one queued job due in three hours and nothing running.
  const due=Date.now()+3*60*60*1000;
  const admin={
    from(table){assert.equal(table,'jobs');let before=Infinity;return {select(){return this;},lte(column,value){assert.equal(column,'run_after');before=Date.parse(value);return this;},eq(column,value){assert.equal(column,'status');return Promise.resolve({count:value==='queued'&&due<=before?1:0});}};},
    async rpc(name){calls.push(name);return {data:true,error:null};},
  };
  assert.deepEqual(await queueTick(admin,'idle'),{queued:0,running:0,traffic:'low',started:false});
  assert.deepEqual(calls,[],'no lease is taken');
});


test('two processed jobs with work remaining hand off exactly once',async()=>{
 const originalTimeout=globalThis.setTimeout,originalDateNow=Date.now;let now=1000,claimed=0,ticks=0;const waits=[];
 Date.now=()=>now;globalThis.setTimeout=(fn,delay)=>{waits.push(delay);now+=delay;fn();return 0;};
 const admin={async rpc(name){
  if(name==='claim_owned_job'){claimed++;if(claimed>2)return{data:null,error:null};now+=31000;return{data:{id:'job-'+claimed,kind:'unknown-fixture',post_id:null,payload:{}},error:null};}
  if(name==='finish_job'||name==='renew_worker_lease'||name==='release_worker_lease')return{data:true,error:null};
  if(name==='fail_job')return{data:null,error:null};
  if(name==='next_worker_wake')return{data:new Date(now).toISOString(),error:null};
  throw Error('Unexpected '+name);
 }};
 try{await runWorker(admin,'worked',async()=>{ticks++;});assert.equal(claimed,2);assert.equal(ticks,1);assert.equal(waits.length,1);}finally{Date.now=originalDateNow;globalThis.setTimeout=originalTimeout;}
});

test('a meal posted just as an empty run gives up its slot is picked up by that run, once',async()=>{
 const calls=[];let round=0;
 const admin={async rpc(name){calls.push(name);
  if(name==='claim_owned_job')return{data:round===1&&calls.filter(c=>c==='claim_owned_job').length===2?{id:'late',kind:'unknown-fixture',post_id:null,payload:{},attempts:1}:null,error:null};
  if(name==='next_worker_wake')return{data:round++===0?new Date(Date.now()-1000).toISOString():null,error:null};
  return{data:true,error:null};
 }};
 await runWorker(admin,'gap',async()=>{});
 assert.equal(calls.filter(c=>c==='try_acquire_worker_lease').length,1);assert.ok(calls.includes('fail_job'),'the late job was worked on in the same run');
 // Work that is due but cannot be claimed yet gets one more look, never a loop.
 calls.length=0;admin.rpc=async name=>{calls.push(name);return{data:name==='next_worker_wake'?new Date(Date.now()-1000).toISOString():name==='claim_owned_job'?null:true,error:null};};
 let ticks=0;await runWorker(admin,'stuck',async()=>{ticks++;});
 assert.equal(calls.filter(c=>c==='claim_owned_job').length,2);assert.equal(ticks,0);
});
