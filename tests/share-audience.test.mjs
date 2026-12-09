import test from 'node:test';
import assert from 'node:assert/strict';
import {captureAudience,needsPublicConfirmation,saveMealAudience} from '../src/lib/sharing/audience.ts';
const id='11111111-1111-4111-8111-111111111111';
test('draft resume outranks a changed profile default; unreadable default is never invented',()=>{
 for(const saved of ['only_me','followers','everyone'])for(const current of ['only_me','followers','everyone',null])assert.equal(captureAudience(saved,current),saved);
 assert.equal(captureAudience(null,'followers'),'followers');assert.equal(captureAudience(null,null),null);
});
test('only explicit widening from a nonpublic audience needs confirmation',()=>{
 for(const before of ['only_me','followers','everyone'])for(const next of ['only_me','followers','everyone'])assert.equal(needsPublicConfirmation(before,next),before!=='everyone'&&next==='everyone');
});
for(const next of ['only_me','followers','everyone'])test(`owner audience ${next} requires an exact matching persisted response`,async()=>{
 const signal=new AbortController().signal,calls=[];
 const confirmed=await saveMealAudience(id,next,async(url,options)=>{calls.push({url,options});return Response.json({id,visibility:next});},signal);
 assert.equal(confirmed,next);assert.equal(calls.length,1);assert.equal(calls[0].url,'/api/posts/'+id+'/visibility');assert.equal(calls[0].options.method,'PATCH');assert.equal(calls[0].options.signal,signal);assert.deepEqual(JSON.parse(calls[0].options.body),{visibility:next});
});
for(const [name,reply]of [
 ['server failure',()=>new Response(null,{status:503})],
 ['nonowner refusal',()=>new Response(null,{status:404})],
 ['other meal',()=>Response.json({id:'22222222-2222-4222-8222-222222222222',visibility:'only_me'})],
 ['missing visibility',()=>Response.json({id})],
 ['different persisted value',()=>Response.json({id,visibility:'everyone'})],
 ['malformed response',()=>new Response('broken',{status:200})],
])test(`${name} never produces a saved receipt`,async()=>{
 await assert.rejects(saveMealAudience(id,'only_me',async()=>reply(),new AbortController().signal));
});
test('invalid meal or audience never reaches transport',async()=>{
 let calls=0;const request=async()=>{calls++;throw Error('must not call');};
 await assert.rejects(saveMealAudience('../other','everyone',request,new AbortController().signal));
 await assert.rejects(saveMealAudience(id,'public',request,new AbortController().signal));assert.equal(calls,0);
});
