import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
process.env.MODEL_API_BASE_URL='http://127.0.0.1:1/v1';process.env.MODEL_API_KEY='offline';
process.env.NEXT_PUBLIC_SUPABASE_URL='https://estimate-trace.invalid';process.env.SUPABASE_SECRET_KEY='offline';
const {estimateFood}=await import('../src/lib/fdc/estimate.ts');
const {encodeCacheFood}=await import('../src/lib/fdc/cache.ts');
const {parseFoodDetail}=await import('../src/lib/fdc/client.ts');
const dry=parseFoodDetail(JSON.parse(readFileSync(new URL('./fixtures/fdc/2656858-official.json',import.meta.url))),2656858);
const {FDC_SEARCH_CACHE_KIND}=await import('../src/lib/fdc/client.ts');
const {resolveFoodMatchDetailed}=await import('../src/lib/fdc/match.ts');
const {scaleNutrition}=await import('../src/lib/fdc/nutrients.ts');
const {approximationLabels}=await import('../src/lib/fdc/approximation-metadata.ts');
const {plainConsumed}=await import('../src/lib/pipeline/wording.ts');
const payload=calories=>({food:true,drink:'not a drink',basis:'cooked dish',calories,protein_g:2,carbs_g:10,fat_g:5,fibre_g:1,sugar_g:1,sodium_mg:100,caffeine_mg:0});
async function scripted(values,fn,bases=[]){
 const old=globalThis.fetch,requests=[];let count=0;
 globalThis.fetch=async(input,init)=>{
  const url=new URL(input);if(url.origin==='https://estimate-trace.invalid')return new Response(null,{status:201});
  assert.equal(url.origin,'http://127.0.0.1:1','no live provider request');
  const body=JSON.parse(init.body),schema=body.text.format.name,request=JSON.parse(body.input[0].content[0].text);requests.push({schema,request});
  const answer=schema==='nutrition_estimate'?{...payload(values[Math.min(count,values.length-1)]),basis:bases[Math.min(count++,bases.length-1)]??request.name+', cooked'}:{id:null,query:request.searches_remaining===1?'soup prepared':null,query_food:request.searches_remaining===1?'soup':null,reason:'No matching record'};
  return Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(answer)}]}]});
 };
 try{return await fn(requests);}finally{globalThis.fetch=old;}
}
for(const [name,ceiling] of [['Soup',200],['Cooked rice',300],['Beef stew',300],['Olive oil',910]]){
 test(name+' estimate uses the same energy ceiling and retries an implausible result once',async()=>{
  await scripted([ceiling+1,ceiling],async requests=>{
   const food=await estimateFood(name,'');assert.equal(food.foodNutrients.find(n=>n.nutrientId===1008).value,ceiling);
   assert.equal(requests.length,2);assert.equal(requests[0].request.maximum_kcal_per_100g,ceiling);assert.ok(requests[1].request.rejected_reason);
  });
  await scripted([ceiling+1],async requests=>{
   await assert.rejects(()=>estimateFood(name,''),error=>error.noEstimate===true);assert.equal(requests.length,2);
  });
 });
}
test('a guarded-refusal retry then corrected estimate yields a disclosed585kcal650g bowl, without clipping',async()=>{
 const db={from(table){assert.equal(table,'fdc_cache');let key;const q={select(){return q},eq(_k,value){key=value;return q},abortSignal(){return q},maybeSingle:async()=>({data:{fetched_at:new Date().toISOString(),response:{kind:FDC_SEARCH_CACHE_KIND,query:key.slice(FDC_SEARCH_CACHE_KIND.length+1),payload:{foods:[encodeCacheFood(dry)]}}},error:null})};return q;}};
 await scripted([350,90],async requests=>{
  const result=await resolveFoodMatchDetailed(db,'curry laksa','',undefined,{approximate:true,portionText:'1 bowl'});
  assert.equal(result.unavailable,null);assert.equal(result.food.approximation.kind,'estimate');
  assert.ok(requests.filter(r=>r.schema==='search_query').every(r=>!r.request.candidates.some(food=>food.id===2656858)),'official dry record never enters chooser');
  const n=scaleNutrition(result.food,650);assert.equal(n.calories,585);
  const summary=plainConsumed({calories:n.calories,protein_g:n.proteinG,carbs_g:n.carbsG,fat_g:n.fatG},approximationLabels([{name:'curry laksa',source_ref:n.sourceRef,micronutrients:n.micronutrients}]));
  assert.match(summary,/model estimate/);assert.deepEqual(requests.map(r=>r.schema),['search_query','search_query','search_query','nutrition_estimate','nutrition_estimate']);
 });
});

test('a model estimate with incompatible raw preparation is asked again once',async()=>{
 await scripted([150,150],async requests=>{
  const food=await estimateFood('Smoked chicken','');assert.equal(food.approximation.basis,'Chicken, smoked');assert.equal(requests.length,2);
 },['Chicken, raw','Chicken, smoked']);
 await scripted([150],async requests=>{
  await assert.rejects(()=>estimateFood('Smoked chicken',''),error=>error.noEstimate===true);assert.equal(requests.length,2);
 },['Chicken, raw']);
});

test('wrong-kind or wrong-protein estimate basis is refused and retried once',async()=>{
 for(const [name,basis] of [['Cooked rice','Soup, prepared'],['Chicken curry','Curry, beef, cooked']]){
  await scripted([150],async requests=>{
   await assert.rejects(()=>estimateFood(name,''),error=>error.noEstimate===true);assert.equal(requests.length,2);
  },[basis]);
 }
});

test('a zero-energy fried food is rejected before a corrected disclosed estimate',async()=>{
 await scripted([0,250],async requests=>{
  const food=await estimateFood('fried cempedak','');assert.equal(food.foodNutrients.find(n=>n.nutrientId===1008).value,250);assert.equal(requests.length,2);
 },['fried cempedak']);
});

test('served dry-style dishes can use a compatible estimate after an implausible one',async()=>{
 for(const [name,basis] of [['Dry curry','Curry, cooked'],['Wantan mee (dry)','Wantan mee, cooked']]){
  await scripted([350,200],async requests=>{
   const food=await estimateFood(name,'');assert.equal(food.foodNutrients.find(n=>n.nutrientId===1008).value,200);assert.equal(requests.length,2);
  },[basis]);
 }
});
