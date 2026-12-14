import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {tsImport} from 'tsx/esm/api';

// RT 12-14: one MODEL_PROVIDER switch (meta|openai), never an automatic fallback.
const env=(values)=>{const old={};for(const [k,v] of Object.entries(values)){old[k]=process.env[k];if(v===undefined)delete process.env[k];else process.env[k]=v;}
 return()=>{for(const [k,v] of Object.entries(old)){if(v===undefined)delete process.env[k];else process.env[k]=v;}};};
const completed=JSON.stringify({status:'completed',output:[{type:'message',content:[{type:'output_text',text:'{"ok":true}'}]}],usage:{input_tokens:3,output_tokens:2}});
async function capture(run){
 const calls=[];calls.traceRequests=[];const real=globalThis.fetch;
 // In a configured stack recordCall also inserts its trace; that is not a second model send.
 globalThis.fetch=async(url,init)=>{if(new URL(String(url)).pathname==='/rest/v1/model_calls'){calls.traceRequests.push({url:String(url),method:init?.method});return Response.json(null,{status:201});}calls.push({url:String(url),auth:new Headers(init?.headers).get('authorization'),body:init?.body?JSON.parse(init.body):null});return new Response(completed,{status:200,headers:{'content-type':'application/json'}});};
 try{await run();}finally{globalThis.fetch=real;}
 return calls;
}
const body={model:'muse-spark-1.3',reasoning:{effort:'low'},instructions:'x',input:'y',text:{format:{type:'json_schema',name:'closest_food',strict:true,schema:{type:'object'}}}};

test('openai sends every /responses call to OpenAI with its key and model and store:false',async()=>{
 const restore=env({MODEL_PROVIDER:'openai',OPENAI_API_KEY:'openai-fixture',OPENAI_MODEL:undefined,MODEL_API_KEY:'meta-fixture',NEXT_PUBLIC_SUPABASE_URL:'https://trace-fixture.supabase.co',SUPABASE_SECRET_KEY:'trace-fixture'});
 try{
  const {createResponse}=await tsImport('../src/lib/meta/client.ts',import.meta.url);
  const calls=await capture(()=>createResponse(body));
  assert.equal(calls.filter(call=>call.url==='https://api.openai.com/v1/responses').length,1);
  assert.equal(calls.length,1);
  assert.deepEqual(calls.traceRequests,[{url:'https://trace-fixture.supabase.co/rest/v1/model_calls',method:'POST'}]);
  assert.equal(calls[0].url,'https://api.openai.com/v1/responses');
  assert.equal(calls[0].auth,'Bearer openai-fixture');
  assert.equal(calls[0].body.model,'gpt-5.4-mini');
  assert.equal(calls[0].body.store,false);
  assert.deepEqual(calls[0].body.text,body.text);
 }finally{restore();}
});

test('meta (the default) keeps the Meta host, key and model, and sends no store field',async()=>{
 const restore=env({MODEL_PROVIDER:undefined,MODEL_API_KEY:'meta-fixture',MODEL_API_BASE_URL:undefined});
 try{
  const {createResponse}=await tsImport('../src/lib/meta/client.ts',import.meta.url);
  const calls=await capture(()=>createResponse(body));
  assert.equal(calls[0].url,'https://api.meta.ai/v1/responses');
  assert.equal(calls[0].auth,'Bearer meta-fixture');
  assert.equal(calls[0].body.model,'muse-spark-1.3');
  assert.equal('store' in calls[0].body,false);
 }finally{restore();}
});

test('an unknown provider or a missing OpenAI key fails before any request: no fallback to Meta',async()=>{
 const {createResponse}=await tsImport('../src/lib/meta/client.ts',import.meta.url);
 for(const values of [{MODEL_PROVIDER:'baseten',MODEL_API_KEY:'meta-fixture'},{MODEL_PROVIDER:'openai',OPENAI_API_KEY:undefined,MODEL_API_KEY:'meta-fixture'}]){
  const restore=env(values);
  try{const calls=await capture(()=>assert.rejects(createResponse(body)));assert.equal(calls.length,0);}finally{restore();}
 }
});

test('SAM is skipped under openai: no request, no regions',async()=>{
 const restore=env({MODEL_PROVIDER:'openai',OPENAI_API_KEY:'openai-fixture',MODEL_API_KEY:'meta-fixture'});
 try{
  const {segmentFoodRegions}=await tsImport('../src/lib/meta/sam.ts',import.meta.url);
  let regions;const calls=await capture(async()=>{regions=await segmentFoodRegions(new Uint8Array([1]),'image/jpeg',10,10);});
  assert.deepEqual(regions,[]);assert.equal(calls.length,0);
 }finally{restore();}
});

test('identify under openai skips the per-user Baseten path and records the OpenAI identity; health probes the active provider',()=>{
 const spark=readFileSync(new URL('../src/lib/meta/spark.ts',import.meta.url),'utf8');
 assert.match(spark,/provider === "open" && openWeightsConfigured\(\) && modelProvider\(\) === "meta"/);
 assert.match(spark,/modelProvider\(\)==="openai"\?\{model:openAiModel\(\),host:"openai"/);
 const probe=readFileSync(new URL('../src/lib/health/probe.ts',import.meta.url),'utf8');
 assert.match(probe,/activeModel\(\)/);assert.doesNotMatch(probe,/process\.env\.MODEL_API_KEY/);
 const sql=readFileSync(new URL('../supabase/migrations/0159_openai_identify_identity.sql',import.meta.url),'utf8');
 assert.match(sql,/identify_host='openai'/);
});
