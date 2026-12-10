import test from 'node:test';
import assert from 'node:assert/strict';
import {searchFoods,getFoodById,FDC_SEARCH_CACHE_KIND} from '../src/lib/fdc/client.ts';
test('user search strings cannot poison typed exact-food cache entries',async()=>{
 const food={fdcId:77,description:'Exact food',dataType:'Foundation',foodNutrients:[]};
 const other={...food,fdcId:88,description:'Search food'};
 const cache=new Map([['fdc-detail:77',{foods:[other]}],['fdc-search:rice',{foods:[other]}]]);
 const admin={from(){let key;const q={select(){return q;},eq(_,value){key=value;return q;},maybeSingle(){return Promise.resolve({data:cache.has(key)?{response:cache.get(key)}:null,error:null,status:200});},upsert({query,response}){cache.set(query,response);return Promise.resolve({error:null,status:201});}};return q;}};
 const original=globalThis.fetch,oldKey=process.env.FDC_API_KEY;process.env.FDC_API_KEY='fixture';const requests=[];
 try{
  globalThis.fetch=async url=>{const u=new URL(url);if(u.pathname.endsWith('/model_calls'))return Response.json(null);assert.equal(u.hostname,'api.nal.usda.gov');requests.push(u.pathname);return Response.json(u.pathname.includes('/food/')?food:{foods:[food]});};
  assert.equal((await getFoodById(admin,77)).fdcId,77); // recover legacy search collision
  assert.equal((await searchFoods(admin,'fdc-detail:77'))[0].fdcId,77); // typed detail is not a search response
  assert.equal((await searchFoods(admin,'rice'))[0].fdcId,77); // reject old prefixed search collision
  const before=requests.length;await getFoodById(admin,77);await searchFoods(admin,'rice');assert.equal(requests.length,before);
  assert.equal(cache.get('fdc-detail-v2:77').kind,'fdc-detail-v2');assert.equal(cache.get('fdc-search-v4:rice').query,'rice');
 }finally{globalThis.fetch=original;if(oldKey===undefined)delete process.env.FDC_API_KEY;else process.env.FDC_API_KEY=oldKey;}
});

test('v3-labelled raw search rows are ignored and refetched into v4 without decoding old food objects',async()=>{
 const food={fdcId:77,description:'Rice, cooked',dataType:'Foundation',foodNutrients:[]};
 const old={kind:'fdc-search-v3',query:'rice',payload:{foods:[food]}},cache=new Map([['fdc-search-v3:rice',old]]),keys=[];
 const admin={from(){let key;return{select(){return this;},eq(_,value){key=value;keys.push(value);return this;},maybeSingle:async()=>({data:cache.has(key)?{response:cache.get(key)}:null,error:null}),upsert({query,response}){cache.set(query,response);return Promise.resolve({error:null});}};}};
 const original=globalThis.fetch,previous=process.env.FDC_API_KEY;process.env.FDC_API_KEY='fixture';let requests=0;
 try{
  globalThis.fetch=async url=>{const u=new URL(url);if(u.pathname.endsWith('/model_calls'))return Response.json(null);assert.equal(u.hostname,'api.nal.usda.gov');requests++;return Response.json({foods:[food]});};
  assert.equal((await searchFoods(admin,'rice'))[0].fdcId,77);assert.equal(requests,2,'broad and strict USDA windows');
  assert.equal((await searchFoods(admin,'rice'))[0].fdcId,77);assert.equal(requests,2,'current cache is reused');
  assert.deepEqual(keys,[FDC_SEARCH_CACHE_KIND+':rice',FDC_SEARCH_CACHE_KIND+':rice']);assert.equal(cache.get('fdc-search-v3:rice'),old);
  assert.equal(cache.get(FDC_SEARCH_CACHE_KIND+':rice').kind,FDC_SEARCH_CACHE_KIND);assert.ok(Array.isArray(cache.get(FDC_SEARCH_CACHE_KIND+':rice').payload.foods[0].nutrients));
 }finally{globalThis.fetch=original;if(previous===undefined)delete process.env.FDC_API_KEY;else process.env.FDC_API_KEY=previous;}
});

test('an untagged exact-food payload is a cache miss, replaced by the current typed response',async()=>{
 const stale={fdcId:77,description:'Old untagged food',dataType:'Foundation',foodNutrients:[]},fresh={...stale,description:'Current USDA food'},cache=new Map([['fdc-detail:77',stale]]);let requests=0;
 const admin={from(){let key;const q={select(){return q;},eq(_,value){key=value;return q;},maybeSingle:async()=>({data:{response:cache.get(key)},error:null,status:200}),upsert({query,response}){cache.set(query,response);return Promise.resolve({error:null,status:201});}};return q;}};
 const original=globalThis.fetch,key=process.env.FDC_API_KEY;process.env.FDC_API_KEY='fixture';
 try{globalThis.fetch=async url=>{if(new URL(url).pathname.endsWith('/model_calls'))return Response.json(null);requests++;return Response.json(fresh);};assert.equal((await getFoodById(admin,77)).description,fresh.description);assert.equal(requests,1);assert.equal(cache.get('fdc-detail-v2:77').kind,'fdc-detail-v2');await getFoodById(admin,77);assert.equal(requests,1);}
 finally{globalThis.fetch=original;if(key===undefined)delete process.env.FDC_API_KEY;else process.env.FDC_API_KEY=key;}
});


test('required declared portions refresh the old extraction once through the existing detail cache',async()=>{
 const {encodeCacheFood}=await import('../src/lib/fdc/cache.ts');
 const {DECLARED_PORTION_FORMAT}=await import('../src/lib/nutrition/units.ts');
 const food={fdcId:77,description:'Gin',dataType:'Survey (FNDDS)',foodNutrients:[],declaredPortions:[]};
 const cache=new Map([['fdc-detail-v2:77',{kind:'fdc-detail-v2',fdcId:77,payload:encodeCacheFood(food)}]]);
 const admin={from(){let key;const q={select(){return q},eq(_,value){key=value;return q},async maybeSingle(){return{data:{response:cache.get(key)},error:null}},async upsert(row){cache.set(row.query,row.response);return{error:null}}};return q}};
 const original=fetch,old=process.env.FDC_API_KEY;process.env.FDC_API_KEY='scripted';let requests=0;
 try{
  globalThis.fetch=async url=>{if(new URL(url).pathname.endsWith('/model_calls'))return Response.json(null);requests++;return Response.json({...food,foodPortions:[{portionDescription:'1 fl oz (no ice)',gramWeight:28,modifier:'30001',measureUnit:{name:'undetermined'}}]});};
  assert.equal((await getFoodById(admin,77)).declaredPortions.length,0,'ordinary readers retain valid old cache');assert.equal(requests,0);
  const result=await getFoodById(admin,77,undefined,{requireDeclaredPortions:true});assert.equal(result.declaredPortions[0].gramWeight,28);assert.equal(requests,1);assert.equal(cache.get('fdc-detail-v2:77').declaredPortionFormat,DECLARED_PORTION_FORMAT);
  await getFoodById(admin,77,undefined,{requireDeclaredPortions:true});assert.equal(requests,1,'new extraction reused');
 }finally{globalThis.fetch=original;if(old===undefined)delete process.env.FDC_API_KEY;else process.env.FDC_API_KEY=old;}
});
test('full-record fixtures use the current declared-portion cache contract without any network read',async()=>{
 const {fixtureCache}=await import('./fixtures/fdc-cache-envelope.mjs'),{DECLARED_PORTION_FORMAT}=await import('../src/lib/nutrition/units.ts');
 const payload={fdcId:173227,description:'Beverages, tea, black, brewed, prepared with tap water',dataType:'SR Legacy',foodNutrients:[{nutrient:{id:1057,name:'Caffeine',unitName:'MG'},amount:20}]};
 const response=fixtureCache({kind:'fdc-detail-v1',fdcId:173227,payload});assert.equal(response.declaredPortionFormat,DECLARED_PORTION_FORMAT);
 const original=globalThis.fetch;try{globalThis.fetch=()=>assert.fail('Current fixture cache must satisfy full-detail admission');const admin={from(){return{select(){return this},eq(_key,value){assert.equal(value,'fdc-detail-v2:173227');return this},maybeSingle:async()=>({data:{response},error:null})}}};const food=await getFoodById(admin,173227,undefined,{requireDeclaredPortions:true});assert.equal(food.description,payload.description);assert.equal(food.foodNutrients[0].value,20);assert.deepEqual(food.declaredPortions,[]);}finally{globalThis.fetch=original;}
});
