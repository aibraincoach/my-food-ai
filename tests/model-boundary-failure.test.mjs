import test from 'node:test';import assert from 'node:assert/strict';import {createRequire} from 'node:module';
import {fixture,fixtureQueueStats} from './helpers/analysis-failure-fixture.mjs';import {identifyItems} from '../src/lib/meta/spark.ts';import {resolveFoodMatchDetailed} from '../src/lib/fdc/match.ts';import {closestGenericFood} from '../src/lib/fdc/approximate.ts';import {estimateFood} from '../src/lib/fdc/estimate.ts';import {segmentFoodRegions} from '../src/lib/meta/sam.ts';import {drainOnce} from '../src/lib/worker/drain.ts';import {failureMessageKey} from '../src/lib/worker/failure-message.ts';
const {APIError,APIConnectionTimeoutError,APIConnectionError}=createRequire(import.meta.url)('openai/core/error');
const boundaries=[['identify',()=>identifyItems(null,'image/jpeg','rice',[])],['choose',db=>resolveFoodMatchDetailed(db,'rice')],['closest',db=>closestGenericFood(db,'rice','','rice')],['estimate',()=>estimateFood('rice','')]];
const rice=[{fdcId:7,description:'Rice, white, cooked',dataType:'SR Legacy',foodNutrients:[{nutrientId:1008,value:130}]}];
for(const [name,run] of boundaries)test(name+': injected actual SDK503 is sanitized at boundary, stored with status and shown by admin',async()=>{
 const f=fixture(rice),original=fetch;let requests=0;globalThis.fetch=async()=>{requests++;throw new APIError(503,{message:'PRIVATE_PROVIDER_BODY'},'PRIVATE_PROVIDER_BODY',new Headers())};
 try{await drainOnce(f.db,{fixture:()=>run(f.db)})}finally{globalThis.fetch=original}
 assert.ok(requests>0);assert.equal(f.reason,'meta: analysis request failed with 503.');assert.equal(failureMessageKey(f.reason),'failureAnalysisRefused');assert.equal(f.calls.find(([n])=>n==='fail_job')[1].p_retriable,true);assert.equal(JSON.stringify(f.traces).includes('PRIVATE_PROVIDER_BODY'),false);
 const stats=await fixtureQueueStats(f.db);assert.equal(stats.errors[0].code,'meta 503');assert.equal(Object.hasOwn(stats.errors[0],'error'),false,'owner stats expose the established compact code, not raw provider text');assert.doesNotMatch(f.reason,/PRIVATE|APIError|responses|\/v1/);
});
test('SAM configured SDK actual503 preserves status without body or path',async()=>{
 const f=fixture(),original=fetch;let calls=0;globalThis.fetch=async()=>{calls++;return Response.json({error:{message:'PRIVATE_PROVIDER_BODY',type:'private',code:'private'}},{status:503,headers:{'retry-after':'120'}})};
 try{await drainOnce(f.db,{fixture:()=>segmentFoodRegions(new Uint8Array([1]),'image/jpeg',1,1)})}finally{globalThis.fetch=original}
 assert.equal(calls,1);assert.equal(f.reason,'meta: analysis request failed with 503.');assert.equal(f.calls.find(([n])=>n==='fail_job')[1].p_retriable,true);assert.doesNotMatch(JSON.stringify(f.traces),/PRIVATE_PROVIDER_BODY/);
});
for(const [name,make,retry] of [['timeout',()=>new APIConnectionTimeoutError(),true],['abort',()=>new DOMException('PRIVATE_PROVIDER_BODY','AbortError'),true],['reset',()=>new TypeError('PRIVATE_PROVIDER_BODY',{cause:Object.assign(new Error('PRIVATE_PROVIDER_BODY'),{code:'ECONNRESET'})}),true],['tls',()=>new APIConnectionError({cause:Object.assign(new Error('PRIVATE_PROVIDER_BODY'),{code:'CERT_HAS_EXPIRED'})}),false]])test(name+': transport records no invented HTTP status and preserves retry',async()=>{
 const f=fixture(),original=fetch;globalThis.fetch=async()=>{throw make()};try{await drainOnce(f.db,{fixture:()=>identifyItems(null,'image/jpeg','rice',[])})}finally{globalThis.fetch=original}
 assert.equal(f.reason,'meta: analysis request failed (transport).');assert.equal(f.calls.find(([n])=>n==='fail_job')[1].p_retriable,retry);assert.doesNotMatch(f.reason,/status|500|503|PRIVATE/);assert.doesNotMatch(JSON.stringify(f.traces),/PRIVATE_PROVIDER_BODY/);
});
for(const status of [400,404,408,409,429,500,503])test('HTTP'+status+' retry decision remains status based',async()=>{
 const f=fixture(),original=fetch;globalThis.fetch=async()=>{throw new APIError(status,{message:'PRIVATE_PROVIDER_BODY'},'PRIVATE_PROVIDER_BODY',new Headers())};try{await drainOnce(f.db,{fixture:()=>estimateFood('rice','')})}finally{globalThis.fetch=original}
 assert.equal(f.reason,`meta: analysis request failed with ${status}.`);assert.equal(f.calls.find(([n])=>n==='fail_job')[1].p_retriable,status===429||status>=500);
});

test('SAM SDK timeout is transport without guessed500 and keeps retry',async()=>{
 const f=fixture(),original=fetch;globalThis.fetch=async()=>{throw new DOMException('PRIVATE_PROVIDER_BODY','AbortError')};
 try{await drainOnce(f.db,{fixture:()=>segmentFoodRegions(new Uint8Array([1]),'image/jpeg',1,1)})}finally{globalThis.fetch=original}
 assert.equal(f.reason,'meta: analysis request failed (transport).');assert.equal(f.calls.find(([n])=>n==='fail_job')[1].p_retriable,true);assert.doesNotMatch(JSON.stringify(f.traces),/PRIVATE_PROVIDER_BODY/);
});
test('status-like provider message is never parsed as HTTP status',async()=>{
 const f=fixture(),original=fetch;globalThis.fetch=async()=>{throw new APIError(undefined,{message:'503 PRIVATE_PROVIDER_BODY'},'503 PRIVATE_PROVIDER_BODY',new Headers())};
 try{await drainOnce(f.db,{fixture:()=>estimateFood('rice','')})}finally{globalThis.fetch=original}
 assert.equal(f.reason,'meta: analysis request failed (transport).');assert.equal(f.calls.find(([n])=>n==='fail_job')[1].p_retriable,false);
});

test('normalized HTTP errors remain ApiError for existing route429 guards',async()=>{
 const {MetaApiError,modelBoundaryError}=await import('../src/lib/meta/client.ts');const {ApiError}=await import('../src/lib/worker/errors.ts');
 const error=modelBoundaryError(new APIError(429,{message:'PRIVATE_PROVIDER_BODY'},'PRIVATE_PROVIDER_BODY',new Headers()));assert.ok(error instanceof ApiError);assert.ok(error instanceof MetaApiError);assert.equal(error.status,429);assert.equal(error.body,'');assert.equal(error.cause,undefined);assert.equal(error.code,undefined);
});
for(const [name,run] of [['identify',()=>identifyItems(null,'image/jpeg','rice',[])],['SAM',()=>segmentFoodRegions(new Uint8Array([1]),'image/jpeg',1,1)]])test(name+': missing configuration is local, before any provider request',async()=>{
 const f=fixture(),original=fetch,key=process.env.MODEL_API_KEY;delete process.env.MODEL_API_KEY;globalThis.fetch=()=>{throw Error('No network allowed')};try{await drainOnce(f.db,{fixture:run})}finally{globalThis.fetch=original;if(key!==undefined)process.env.MODEL_API_KEY=key}
 assert.equal(f.reason,'Model service is not configured.');assert.equal(failureMessageKey(f.reason),'failureMeal');assert.equal(f.calls.find(([n])=>n==='fail_job')[1].p_retriable,false);
});
for(const [name,run] of [['refusal',()=>identifyItems(null,'image/jpeg','rice',[])],['invalidJSON',()=>estimateFood('rice','')],['retryLimit',async()=>{const {fetchWithRetry}=await import('../src/lib/meta/client.ts');return fetchWithRetry('https://model.invalid/v1/responses',{},1000,'offline',-1)}]])test(name+': logical retry code is not recorded as a provider HTTP status',async()=>{
 const f=fixture(),original=fetch;globalThis.fetch=async()=>name==='refusal'?Response.json({status:'completed',output:[{type:'message',content:[{type:'refusal',refusal:'PRIVATE_PROVIDER_BODY'}]}]}):new Response('PRIVATE_PROVIDER_BODY',{status:200});
 try{await drainOnce(f.db,{fixture:run})}finally{globalThis.fetch=original}
 assert.equal(f.reason,'meta: analysis request failed.');assert.equal(f.calls.find(([n])=>n==='fail_job')[1].p_retriable,true);assert.doesNotMatch(f.reason,/status|500|502|503|PRIVATE/);assert.equal(failureMessageKey(f.reason),'failureAnalysisRefused');
});

// This same fixture is consumed by held #1377's TypeScript and actual-SQL
// projection tests once the stacks combine; no copied parser lives here.
test('shared admin corpus contains the exact sanitized writer strings',async()=>{
 const {readFileSync}=await import('node:fs');
 const {storedModelFailure,modelBoundaryError,MetaApiError}=await import('../src/lib/meta/client.ts');
 const rows=JSON.parse(readFileSync('tests/fixtures/admin-error-codes.json','utf8')).filter(row=>row.source.startsWith('1523 '));
 assert.equal(rows.length,9);
 for(const row of rows){
  const match=row.source.match(/HTTP (\d{3})/);
  const error=match?modelBoundaryError(new APIError(Number(match[1]),{},'PRIVATE',new Headers())):row.source.includes('transport')?modelBoundaryError(new TypeError('PRIVATE')):new MetaApiError(502,'PRIVATE');
  assert.equal(storedModelFailure(error),row.value);
 }
});
