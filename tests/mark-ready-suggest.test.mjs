import test from 'node:test';
import assert from 'node:assert/strict';
import {scheduleSuggestAfterReady} from '../src/lib/pipeline/persist.ts';

test('scheduleSuggestAfterReady defers when deferSuggest is provided',async()=>{
 let deferred=false;let ran=false;
 const admin={};
 const orig=console.error;console.error=()=>{};
 try{
  await scheduleSuggestAfterReady(admin,'post-1',task=>{deferred=true;void task();});
 }finally{console.error=orig;}
 assert.equal(deferred,true);
});

test('scheduleSuggestAfterReady runs suggest (integration: skips when post not ready)',async()=>{
 const rpcCalls=[];
 const admin={from(){return{select(){return this;},eq(){return this;},maybeSingle:async()=>({data:{status:'processing'},error:null})};},rpc:(...args)=>{rpcCalls.push(args);return{data:null,error:null};}};
 const orig=console.error;console.error=()=>{};
 try{
  await scheduleSuggestAfterReady(admin,'00000000-0000-4000-8000-000000000099');
 }finally{console.error=orig;}
 assert.equal(rpcCalls.length,0);
});