import {notInTables} from './fixtures/local-foods.mjs';
import test from 'node:test';import assert from 'node:assert/strict';
import {FOOD_MATCH_VERSION} from '../src/lib/fdc/version.ts';
import {searchFoods,getFoodById} from '../src/lib/fdc/client.ts';import {traceNutritionReuse} from '../src/lib/fdc/match.ts';
test('network lookups and copied nutrition keep provenance while cache hits write no trace',async()=>{
 const previousFetch=globalThis.fetch,previousUrl=process.env.NEXT_PUBLIC_SUPABASE_URL,previousKey=process.env.SUPABASE_SECRET_KEY,previousFdc=process.env.FDC_API_KEY;
 process.env.NEXT_PUBLIC_SUPABASE_URL='https://trace.test';process.env.SUPABASE_SECRET_KEY='fixture-only';process.env.FDC_API_KEY='fixture-only';
 const records=[],cache=new Map(),requests=[];let network=0;
 const foods=[{fdcId:7,description:'Carrots, raw',dataType:'Foundation',foodNutrients:[{nutrientId:1008,nutrientName:'Energy',unitName:'KCAL',value:41}]}];
 globalThis.fetch=async(input,init)=>{
  const url=typeof input==='string'?input:input instanceof URL?input.href:input.url;
  if(url.startsWith('https://trace.test/rest/v1/model_calls')){records.push(JSON.parse(init.body));return new Response(null,{status:201});}
  if(url.startsWith('https://api.nal.usda.gov/')&&new URL(url).pathname.includes('/food/')){network++;return Response.json({fdcId:7,description:'Carrots, raw',dataType:'Foundation',foodNutrients:[{nutrient:{id:1008,name:'Energy',unitName:'KCAL'},amount:41}]});}
  if(url.startsWith('https://api.nal.usda.gov/')){assert.equal(init.method,'POST');requests.push(JSON.parse(init.body));network++;return Response.json({foods});}
  throw Error('Unexpected network destination');
 };
 const db={from(){return{select(){return{eq(_key,value){return{async maybeSingle(){return{data:cache.has(value)?{fetched_at:new Date().toISOString(),response:cache.get(value)}:null,error:null}}}}}},async upsert(row){cache.set(row.query,row.response);return{error:null}}}}};
 notInTables(db);
 try{
  assert.equal((await searchFoods(db,'raw carrots'))[0].fdcId,7);
  assert.equal(network,2,'network resolution performs broad and strict generic requests');
  assert.equal(records.length,1,'network search writes its trace');
  assert.equal((await searchFoods(db,'raw carrots'))[0].fdcId,7);
  assert.equal(network,2,'the second lookup reuses the merged cache');
  assert.equal(records.length,1,'cached search writes no trace');
  assert.equal((await getFoodById(db,7)).fdcId,7);
  assert.equal(network,3,'detail miss performs a USDA lookup');
  assert.equal(records.length,2,'network detail writes its trace');
  assert.equal((await getFoodById(db,7)).fdcId,7);
  assert.equal(network,3,'detail hit avoids USDA');
  assert.equal(records.length,2,'cached detail writes no trace');
  await traceNutritionReuse('raw carrots',{source_ref:'7'},'copied','fixture-item');
  assert.equal(network,3);assert.deepEqual(requests.map(r=>r.query),['raw carrots','+raw +carrots']);
  assert.deepEqual(requests.map(r=>r.dataType),[['Foundation','SR Legacy','Survey (FNDDS)','Branded'],['Foundation','SR Legacy','Survey (FNDDS)']]);
  assert.equal(records.length,3);
  for(const record of records.slice(0,1)){const payload=JSON.parse(record.response_text);assert.deepEqual(payload.ids,[7]);assert.equal(payload.foods,undefined);assert.equal(record.response_text.includes('Carrots, raw'),false);}
  assert.deepEqual(records.map(r=>JSON.parse(r.request_text).source),['network','network','copied']);
  assert.equal(records[1].fdc_id,7,'network detail provenance remains');assert.equal(JSON.parse(records[1].response_text).id,7);
  assert.equal(records[2].fdc_id,7);assert.equal(JSON.parse(records[2].request_text).sourceItem,'fixture-item');
  assert.equal(JSON.parse(records[2].request_text).matcherVersion,undefined,'legacy copy cannot certify the current matcher');
  await traceNutritionReuse('raw carrots',{source_ref:'7',resolution:{source:'selected',name:'raw carrots',reference:'7',matcherVersion:FOOD_MATCH_VERSION}},'copied','fixture-item');
  assert.equal(JSON.parse(records[3].request_text).matcherVersion,FOOD_MATCH_VERSION);
  await traceNutritionReuse('raw carrots',{source_ref:'7',resolution:{source:'selected',name:'raw carrots',reference:'7',matcherVersion:FOOD_MATCH_VERSION}},'retained','fixture-item');
  assert.equal(JSON.parse(records[4].request_text).matcherVersion,undefined,'editing does not certify an old match');
 }finally{globalThis.fetch=previousFetch;if(previousUrl===undefined)delete process.env.NEXT_PUBLIC_SUPABASE_URL;else process.env.NEXT_PUBLIC_SUPABASE_URL=previousUrl;if(previousKey===undefined)delete process.env.SUPABASE_SECRET_KEY;else process.env.SUPABASE_SECRET_KEY=previousKey;if(previousFdc===undefined)delete process.env.FDC_API_KEY;else process.env.FDC_API_KEY=previousFdc;}
});
