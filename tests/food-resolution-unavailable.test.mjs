import {withLocalFoods} from './fixtures/local-foods.mjs';
import {fixtureCache} from './fixtures/fdc-cache-envelope.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
process.env.MODEL_API_BASE_URL='http://127.0.0.1:1/v1';process.env.MODEL_API_KEY='offline-meta';
process.env.NEXT_PUBLIC_SUPABASE_URL='https://trace.invalid';process.env.SUPABASE_SECRET_KEY='offline-trace';
const {resolveFoodMatchDetailed}=await import('../src/lib/fdc/match.ts');

// Use a real cached search response and real model-response parsers, with no network providers.
async function resolveFixture({foods=[],closest=null,estimate=null,approximate=true,name='ceramic plate'}){
 const original=globalThis.fetch,records=[],schemas=[];
 const db={from(table){assert.equal(table,'fdc_cache');return{select(){return this},eq(){return this},abortSignal(){return this},async maybeSingle(){return{data:{fetched_at:new Date().toISOString(),response:fixtureCache({kind:'fdc-search-v3',query:name.toLowerCase(),payload:{foods}})},error:null}}}}};
 withLocalFoods(db,foods);
 globalThis.fetch=async(input,init)=>{
  const url=new URL(input),body=JSON.parse(init?.body||'{}');
  if(url.origin==='https://trace.invalid'){records.push(body);return new Response(null,{status:201});}
  assert.equal(url.port,'1','no USDA or live model calls');
  const schema=body.text.format.name;schemas.push(schema);
  const value=schema==='search_query'?{id:null,query:null,query_food:null,reason:'No exact match'}:schema==='closest_food'?{id:closest,reason:'Different kind of food',main_components:['food']}:estimate;
  assert.ok(value,'unexpected estimation call');
  return Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(value)}]}]});
 };
 try{return{result:await resolveFoodMatchDetailed(db,name,'',undefined,{approximate}),records,schemas};}
 finally{globalThis.fetch=original;}
}

test('one-search rejection enters closest matching and retains the selected generic food',async()=>{
 const food={fdcId:7,description:'Plain food',dataType:'Foundation',foodNutrients:[{nutrientId:1008,nutrientName:'Energy',unitName:'KCAL',value:100}]};
 const {result,records,schemas}=await resolveFixture({foods:[food],closest:'7'});
 assert.equal(result.food.fdcId,7);assert.equal(result.food.approximation.kind,'closest');assert.equal(result.unavailable,null);
 assert.deepEqual(schemas,['search_query','closest_food']);
 const resolution=records.find(r=>r.kind==='fdc'&&JSON.parse(r.request_text).event==='food_resolution');
 assert.equal(JSON.parse(resolution.response_text).searches,1);
 assert.ok(records.some(r=>r.kind==='fdc'&&JSON.parse(r.request_text).event==='food_approximation'));
});

test('non-food and unusable estimate outcomes have distinct durable reasons',async()=>{
 const base={food:false,drink:'not a drink',caffeine_mg:null,basis:'not food',calories:null,protein_g:null,carbs_g:null,fat_g:null,fibre_g:null,sugar_g:null,sodium_mg:null};
 for(const [estimate,code] of [[base,'not_food'],[{...base,food:true},'no_estimate']]){
  const {result,schemas}=await resolveFixture({estimate});
  assert.deepEqual(schemas,['search_query','search_query',...Array(estimate.food?2:1).fill('nutrition_estimate')]);
  assert.equal(result.food,null);assert.equal(result.unavailable.code,code);assert.ok(result.unavailable.detail);
 }
 const {result,schemas}=await resolveFixture({approximate:false});
 assert.deepEqual(result,{food:null,unavailable:{code:'no_match',detail:'No exact match'}});
 assert.deepEqual(schemas,['search_query']);
});

test('a rejected caffeine estimate is visible, preserves category and returns without retry',async()=>{
 const estimate={food:true,drink:'coffee',caffeine_mg:null,basis:'coffee',calories:1,protein_g:0,carbs_g:0,fat_g:0,fibre_g:0,sugar_g:0,sodium_mg:0};
 const {result,schemas}=await resolveFixture({estimate,name:'Kopi talua'});
 assert.equal(result.food,null);assert.equal(result.unavailable.code,'no_caffeine');assert.equal(result.unavailable.foodCategory,'coffee');
 assert.equal(schemas.filter(s=>s==='nutrition_estimate').length,1);
 const {scaleNutrition}=await import('../src/lib/fdc/nutrients.ts');const n=scaleNutrition(result.food,240,result.unavailable);assert.equal(n.foodCategory,'coffee');
 const {unavailableSentence}=await import('../src/lib/fdc/unavailable.ts');const {nutritionTranslator}=await import('../src/i18n/nutrition.ts');
 assert.match(unavailableSentence('Kopi talua',n.sourceRef,nutritionTranslator('en'),'en'),/Kopi talua.*no usable caffeine figure.*not used/);
});
