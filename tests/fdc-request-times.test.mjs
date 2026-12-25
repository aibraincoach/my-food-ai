// #1976: every stored food lookup says how long USDA took, how long we waited, and how each request ended.
import test,{mock} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {notInTables} from './fixtures/local-foods.mjs';
import {once} from 'node:events';
import {fdcFetch,searchFoods,getFoodById,FdcRateLimited,FdcUnavailable,FDC_REQUEST_MS} from '../src/lib/fdc/client.ts';
import {traceContext} from '../src/lib/trace/context.ts';
process.env.FDC_API_KEY='fixture';
const food={fdcId:7,description:'Rice',dataType:'Foundation',foodNutrients:[]};
const q={select:()=>q,eq:()=>q,abortSignal:()=>q,maybeSingle:async()=>({data:null,error:null,status:200}),upsert:()=>q,then:r=>Promise.resolve({error:null,status:200}).then(r)};
const db=notInTables({from:()=>q});
// USDA's address is fixed in the client, so send its requests to a local server.
async function usda(handler,run){
 const app=createServer(handler);app.listen(0,'127.0.0.1');await once(app,'listening');
 const real=globalThis.fetch,base=`http://127.0.0.1:${app.address().port}`;
 globalThis.fetch=(url,init)=>real(String(url).startsWith('https://api.nal.usda.gov')?base+new URL(url).pathname+new URL(url).search:url,init);
 const rows=[];
 try{await run({rows,base,call:fn=>traceContext.run({postId:null,traceRows:rows},fn),request:n=>JSON.parse(rows[n].request_text)});}
 finally{globalThis.fetch=real;app.closeAllConnections();await new Promise(done=>app.close(done));}
}
const body=async request=>{let text='';for await(const part of request)text+=part;return JSON.parse(text);};
const answer=(response,value)=>{response.writeHead(200,{'content-type':'application/json'});response.end(JSON.stringify(value));};
test('a slow answer and a wait USDA asked for are different numbers',async()=>{
 let broad=0;
 await usda(async(request,response)=>{
  const generic=(await body(request)).query.startsWith('+');
  if(generic){setTimeout(()=>answer(response,{foods:[food]}),400);return;}
  if(++broad===1){response.writeHead(429,{'Retry-After':'1'});response.end();return;}
  answer(response,{foods:[food]});
 },async({call,rows,request})=>{
  assert.equal((await call(()=>searchFoods(db,'rice'))).length,1);assert.equal(rows.length,1,'no extra row');
  const {all,generic}=request(0).requests;
  assert.deepEqual(all.map(r=>r.status),[429,200]);assert.equal(all[0].retryAfter,1);assert.equal(all[0].waitedMs,undefined);
  assert.ok(all[1].waitedMs>=950,'the wait');assert.ok(all[1].ms<900,'the wait is not counted as USDA time');
  assert.equal(generic.length,1);assert.ok(generic[0].ms>=380);assert.equal(generic[0].waitedMs,undefined);
  assert.equal(request(0).query,'rice');
 });
});
test('a time covers the whole answer, not only its first byte',()=>usda((_request,response)=>{
 response.writeHead(200);response.write('{');setTimeout(()=>response.end('}'),300);
},async({base})=>{const requests=[];assert.deepEqual(await(await fdcFetch(base,{},requests)).json(),{});assert.ok(requests[0].ms>=280);}));
test('a failed lookup keeps its request times too',()=>usda((_request,response)=>{response.writeHead(429,{'Retry-After':'120'});response.end();},async({call,request})=>{
 await assert.rejects(call(()=>getFoodById(db,7)),FdcRateLimited);
 assert.equal(request(0).requests[0].status,429);assert.equal(request(0).requests[0].retryAfter,120);
}));
test('lookups that share one search are marked, so its requests are counted once',()=>usda(async(request,response)=>{await body(request);setTimeout(()=>answer(response,{foods:[food]}),50);},async({call,request})=>{
 await call(()=>Promise.all([searchFoods(db,'rice'),searchFoods(db,'rice')]));
 assert.deepEqual([request(0),request(1)].map(r=>r.requests.shared===true).sort(),[false,true]);
}));
test('a very long query does not push the times out of the stored row',()=>usda(async(request,response)=>{await body(request);answer(response,{foods:[]});},async({call,rows})=>{
 await call(()=>searchFoods(db,'rice '.repeat(200)));assert.match(rows[0].request_text,/"requests":\{"all":\[\{"ms":\d+,"status":200/);
}));
for(const [name,read] of [['search',()=>searchFoods(db,'rice')],['detail',()=>getFoodById(db,7)]])for(const part of ['no answer','an answer that stops halfway'])test(`${name}: ${part} ends at the limit and the meal waits for USDA`,async()=>{
 let arrived=0,seen;const reached=new Promise(resolve=>{seen=resolve;});
 await usda((_request,response)=>{if(part!=='no answer'){response.writeHead(200);response.write('{');}if(++arrived===(name==='search'?2:1))seen();},async({call,request})=>{
  mock.timers.enable({apis:['setTimeout']});
  try{
   const result=call(read).then(()=>null,error=>error);
   await reached;await new Promise(resolve=>setImmediate(resolve));
   mock.timers.tick(FDC_REQUEST_MS-1);await new Promise(resolve=>setImmediate(resolve));
   mock.timers.tick(1);
   const error=await result;assert.ok(error instanceof FdcUnavailable,String(error));
  }finally{mock.timers.reset();}
  const requests=request(0).requests;assert.equal((requests.all??requests)[0].status,'timeout');
 });
});
test('a cancelled job is not mistaken for USDA being down',()=>usda(()=>{},async({base})=>{
 const stop=new AbortController();const requests=[];const run=fdcFetch(base,{signal:stop.signal},requests);setTimeout(()=>stop.abort(Error('stopped')),50);
 await assert.rejects(run,error=>!(error instanceof FdcUnavailable));assert.equal(requests[0].status,'failed');
}));
