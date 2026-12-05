import test from 'node:test';
import assert from 'node:assert/strict';
import {traceContext} from '../src/lib/trace/context.ts';
process.env.MODEL_API_KEY='fixture-only';
process.env.MODEL_API_BASE_URL='https://fixture.invalid/v1';
const {createResponseRetrying404}=await import('../src/lib/meta/retry404.ts');
const {MetaApiError}=await import('../src/lib/meta/client.ts');
const ok=()=>Response.json({status:'completed',output:[],usage:{input_tokens:1,output_tokens:1}});
async function scenario(reply,run){
 const fetch=globalThis.fetch,timer=globalThis.setTimeout,rows=[],requests=[],delays=[];
 globalThis.fetch=async(url,init)=>{assert.equal(String(url),'https://fixture.invalid/v1/responses');requests.push(JSON.parse(init.body));return reply(requests.length);};
 globalThis.setTimeout=(fn,ms,...args)=>{if([1000,2000,3000].includes(ms)){delays.push(ms);return timer(fn,0,...args);}return timer(fn,ms,...args);};
 try{return await traceContext.run({postId:null,traceRows:rows},()=>run({rows,requests,delays}));}
 finally{globalThis.fetch=fetch;globalThis.setTimeout=timer;}
}
const request={model:'fixture-only',input:[],max_output_tokens:10};
const retries=rows=>rows.map(row=>JSON.parse(row.request_text).empty404_retries);
test('an observed whitespace-empty 404 retries once and the recorded attempts show 0 then 1',async()=>{
 await scenario(n=>n===1?new Response(' \n\t',{status:404}):ok(),async({rows,requests,delays})=>{
  assert.equal((await createResponseRetrying404(request)).status,'completed');assert.equal(requests.length,2);assert.deepEqual(delays,[1000]);assert.deepEqual(retries(rows),[0,1]);
  assert.ok(requests.every(body=>!Object.hasOwn(body,'empty404_retries')),'retry metadata is trace-only');
 });
});
for(const body of['{"error":{"message":"Missing model"}}','Resource not found'])test('a nonempty 404 body fails after one provider request: '+body,async()=>{
 await scenario(()=>new Response(body,{status:404}),async({rows,requests,delays})=>{
  await assert.rejects(createResponseRetrying404(request),e=>e instanceof MetaApiError&&e.status===404&&e.body===body);assert.equal(requests.length,1);assert.deepEqual(delays,[]);assert.deepEqual(retries(rows),[0]);
 });
});
test('four observed empty 404s stop at four requests with the existing backoff and final retry count 3',async()=>{
 await scenario(()=>new Response('',{status:404}),async({rows,requests,delays})=>{
  await assert.rejects(createResponseRetrying404(request),e=>e instanceof MetaApiError&&e.status===404);assert.equal(requests.length,4);assert.deepEqual(delays,[1000,2000,3000]);assert.deepEqual(retries(rows),[0,1,2,3]);
 });
});
test('a 404 whose body cannot be read is not evidence of an empty body and is never retried',async()=>{
 await scenario(()=>new Response(new ReadableStream({start(controller){controller.error(Error('scripted body failure'));}}),{status:404}),async({rows,requests,delays})=>{
  await assert.rejects(createResponseRetrying404(request),e=>e instanceof MetaApiError&&e.status===404);assert.equal(requests.length,1);assert.deepEqual(delays,[]);assert.deepEqual(retries(rows),[0]);
 });
});

test('aborting during an empty-404 backoff cancels the timer before another attempt',async()=>{
 await scenario(()=>new Response('',{status:404}),async({requests})=>{
  const controller=new AbortController(),timer=globalThis.setTimeout;
  let backoffFired=false;
  globalThis.setTimeout=(fn,ms,...args)=>{
   if(ms!==1000)return timer(fn,ms,...args);
   const handle=timer(()=>{backoffFired=true;fn(...args);},50);
   setImmediate(()=>controller.abort(Error('cancelled during backoff')));
   return handle;
  };
  try{
   await assert.rejects(createResponseRetrying404(request,4,{signal:controller.signal}),error=>error.message==='cancelled during backoff');
   assert.equal(backoffFired,false,'abort settles before the backoff callback fires');
   assert.equal(requests.length,1);
  }finally{globalThis.setTimeout=timer;}
 });
});

test('the worker deadline cancels empty-404 backoff even without a caller signal',async()=>{
 await scenario(()=>{
  traceContext.getStore().deadlineAt=Date.now()-1;
  return new Response('',{status:404});
 },async({requests})=>{
  const timer=globalThis.setTimeout;let backoffFired=false;
  globalThis.setTimeout=(fn,ms,...args)=>ms===1000?timer(()=>{backoffFired=true;fn(...args);},50):timer(fn,ms,...args);
  try{
   await assert.rejects(createResponseRetrying404(request));
   assert.equal(backoffFired,false,'the worker deadline settles before the backoff callback');
   assert.equal(requests.length,1);
  }finally{globalThis.setTimeout=timer;}
 });
});
