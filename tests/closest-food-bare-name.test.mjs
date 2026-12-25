import {withLocalFoods} from './fixtures/local-foods.mjs';
import {fixtureCache} from './fixtures/fdc-cache-envelope.mjs';
// node --import tsx --test tests/closest-food-bare-name.test.mjs
// #572: when the first decision names no base food, the closest step searches the item's own bare name.
import test from 'node:test';
import assert from 'node:assert/strict';
process.env.MODEL_API_BASE_URL='http://127.0.0.1:1/v1';process.env.MODEL_API_KEY='offline-meta';
process.env.NEXT_PUBLIC_SUPABASE_URL='https://trace.invalid';process.env.SUPABASE_SECRET_KEY='offline-trace';
const {resolveFoodMatchDetailed,foodSearchQuery,ofBrand}=await import('../src/lib/fdc/match.ts');
const {scaleNutrition}=await import('../src/lib/fdc/nutrients.ts');
const {storedNutrition}=await import('../src/lib/nutrition/portion.ts');
const {sumNutrition}=await import('../src/lib/nutrition/totals.ts');
const {approximationLabels}=await import('../src/lib/fdc/approximation-metadata.ts');
const {nutritionTranslator}=await import('../src/i18n/nutrition.ts');
const {persistAnalysis}=await import('../src/lib/pipeline/persist.ts');
const {FDC_SEARCH_CACHE_KIND}=await import('../src/lib/fdc/client.ts');

const refusedEstimate={food:true,drink:'not a drink',caffeine_mg:0,basis:'out of range fixture',calories:911,protein_g:1,carbs_g:1,fat_g:1,fibre_g:0,sugar_g:0,sodium_mg:0};
const estimateReply=()=>Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(refusedEstimate)}]}]});
const kcal=value=>[{nutrientId:1008,nutrientName:'Energy',unitName:'KCAL',value}];
const branded={fdcId:11,description:'Snack chips, pasta flavour',dataType:'Branded',foodNutrients:kcal(500)};
const generic={fdcId:22,description:'Pasta, cooked, enriched',dataType:'SR Legacy',foodNutrients:kcal(158)};

async function publication(result,name){
 let saved;const row=storedNutrition(scaleNutrition(result.food,100,result.unavailable),'synthetic-item');
 const db={from(table){assert.equal(table,'posts');const q={select(){return q},eq(){return q},abortSignal(){return q},single:async()=>({data:{caption:'Synthetic matcher contract',author_locale:'en'},error:null})};return q;},async rpc(name,args){if(name==='persist_analysis_with_facts'){saved=args;return{data:false,error:null};}assert.ok(['write_pending_names','write_pending_kcal'].includes(name));return{data:true,error:null};}};
 await persistAnalysis(db,{postId:'synthetic-post',regions:[],captionOnly:[{name,portionText:'100 g',portionGrams:100,confidence:1}],summary:'Untrusted 99999 kcal',needsInput:{short:'clarify',question:'Which?'},hasNotEaten:true},[row],'synthetic-job');
 assert.ok(saved);return saved;
}
test('a first decision with no base food sends the bare item name to the closest-record search',async()=>{
 const name='Fried pasta-snack!',bare=foodSearchQuery(name);
 assert.equal(bare,'Fried pasta snack');
 const original=globalThis.fetch,cacheKeys=[],records=[],schemas=[];
 // Cached search fixture answers any query; every looked-up key is recorded. A cache miss would hit USDA and fail.
 const db={from(table){assert.equal(table,'fdc_cache');let key;return{select(){return this},eq(_c,value){key=value;cacheKeys.push(value);return this},abortSignal(){return this},
  async maybeSingle(){return{data:{fetched_at:new Date().toISOString(),response:fixtureCache({kind:'fdc-search-v3',query:key.slice(FDC_SEARCH_CACHE_KIND.length+1),payload:{foods:[branded,generic]}})},error:null}}}}},searches=[];withLocalFoods(db,[branded,generic],searches);
 globalThis.fetch=async(input,init)=>{
  const url=new URL(input),body=JSON.parse(init?.body||'{}');
  if(url.origin==='https://trace.invalid'){records.push(body);return new Response(null,{status:201});}
  assert.equal(url.port,'1','no USDA or live model calls');
  const schema=body.text.format.name;schemas.push(schema);
  const value=schema==='search_query'?{id:null,query:null,query_food:null,reason:'No compatible record; no base food named'}
   :schema==='closest_food'?{id:'22',reason:'Boiled rather than fried',main_components:['pasta']}:null;
  assert.ok(value,`unexpected ${schema} call: the closest step did not supply a record`);
  return Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(value)}]}]});
 };
 let result;
 let saved;try{result=await resolveFoodMatchDetailed(db,name,'',undefined,{approximate:true});saved=await publication(result,name);}
 finally{globalThis.fetch=original;}
 assert.deepEqual(schemas,['search_query','closest_food'],'no question is asked about an empty list of packaged foods');
 const approx=records.filter(r=>r.kind==='fdc').map(r=>JSON.parse(r.request_text)).find(r=>r.event==='food_approximation');
 assert.ok(approx,'closest-record step ran');
 assert.equal(approx.query,bare,'closest step searched the item\'s own bare name');
 const key=`${FDC_SEARCH_CACHE_KIND}:${bare.toLowerCase()}`;
 assert.deepEqual(searches,[bare,bare],'first search and closest search both use the bare name');
 assert.deepEqual(cacheKeys,[key],'USDA is asked once, for packaged foods');
 assert.equal(result.unavailable,null);
 assert.equal(result.food.fdcId,22);
 assert.deepEqual(result.food.approximation,{kind:'closest',basis:'Pasta, cooked, enriched'});
 const n=scaleNutrition(result.food,100),row=storedNutrition(n,'synthetic-item');assert.equal(n.calories,158);
 assert.equal(sumNutrition([{...row,name},{calories:42,name:'Other meal'}]).calories,200,'existing day-total calculator counts closest nutrition');
 const labels=approximationLabels([{...row,name}]);assert.equal(labels.length,1);
 for(const locale of['en','ja'])assert.equal(nutritionTranslator(locale)('approxUSDA',labels[0]),locale==='en'?'Nutrition for Fried pasta-snack! is taken from the closest USDA record, Pasta, cooked, enriched.':'Fried pasta-snack!の栄養は、最も近い USDA の記録（Pasta, cooked, enriched）に基づいています。');
 assert.equal(saved.p_items[0].nutrition.calories,158);assert.equal(saved.p_message.values.totals.calories,158);assert.equal(saved.p_message.values.approximations[0].kind,'closest');

});

for(const [label,bad]of[
 ['dry',{fdcId:30,description:'Pasta, dry',dataType:'SR Legacy',foodNutrients:kcal(371)}],
 ['raw',{fdcId:31,description:'Pasta, raw',dataType:'Foundation',foodNutrients:kcal(100)}],
 ['kind',{fdcId:32,description:'Soup, chicken, cooked',dataType:'Survey (FNDDS)',foodNutrients:kcal(70)}],
 ['density',{fdcId:33,description:'Pasta, cooked',dataType:'SR Legacy',foodNutrients:kcal(911)}]
])test('same Fried pasta-snack rejects '+label+', searches once more, publishes unavailable with no guessed number',async()=>{
 const name='Fried pasta-snack!',bare=foodSearchQuery(name),keys=[],requests=[],trace=[],old=globalThis.fetch;
 const db={from(table){assert.equal(table,'fdc_cache');let key;const q={select(){return q},eq(_k,value){key=value;keys.push(value);return q},abortSignal(){return q},maybeSingle:async()=>({data:{fetched_at:new Date().toISOString(),response:fixtureCache({kind:'fdc-search-v3',query:key.slice(FDC_SEARCH_CACHE_KIND.length+1),payload:{foods:[bad]}})},error:null})};return q}},searches=[];withLocalFoods(db,[bad],searches);
 globalThis.fetch=async(input,init)=>{const url=new URL(input),body=JSON.parse(init?.body||'{}');if(url.origin==='https://trace.invalid'){trace.push(body);return new Response(null,{status:201});}assert.equal(url.origin,'http://127.0.0.1:1');if(body.text.format.name==='nutrition_estimate')return estimateReply();assert.equal(body.text.format.name,'search_query','no ineligible closest selection, composition or estimate call');const request=JSON.parse(body.input[0].content[0].text);requests.push(request);assert.deepEqual(request.candidates,[]);return Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({id:null,query:request.searches_remaining===1?'pasta prepared':null,query_food:request.searches_remaining===1?'pasta':null,reason:'No eligible '+label+' reference'})}]}]});};
 try{
  const result=await resolveFoodMatchDetailed(db,name,'',undefined,{approximate:true});assert.equal(result.food,null);assert.equal(result.unavailable.code,'no_estimate');assert.equal(scaleNutrition(result.food,100,result.unavailable).calories,null);
  assert.deepEqual(requests.map(r=>r.searches_remaining),[2,1]);assert.ok(requests[1].rejected_reasons);
  const key=FDC_SEARCH_CACHE_KIND+':'+bare.toLowerCase();assert.deepEqual(keys,[key]);assert.deepEqual(searches,[bare,bare,'+pasta prepared']);
  const saved=await publication(result,name);assert.equal(saved.p_items[0].nutrition.calories,null);assert.equal(saved.p_message.values.totals.calories,null);assert.deepEqual(saved.p_message.values.approximations,[]);assert.ok(!JSON.stringify(saved.p_message).includes('99999'));
 }finally{globalThis.fetch=old;}
});

for(const mode of['recover','duplicate','none','branded'])test('closest refusal '+mode+' gates every closest decision and uses at most one distinct final search',async()=>{
 const name='Fried pasta-snack!',bare=foodSearchQuery(name),keys=[],calls=[],old=globalThis.fetch;
 const db={from(table){assert.equal(table,'fdc_cache');let key;const q={select(){return q},eq(_k,value){key=value;keys.push(value);return q},abortSignal(){return q},maybeSingle:async()=>({data:{fetched_at:new Date().toISOString(),response:fixtureCache({kind:'fdc-search-v3',query:key.slice(FDC_SEARCH_CACHE_KIND.length+1),payload:{foods:[mode==='branded'&&key.endsWith('+pasta prepared')?{...generic,dataType:'Branded',description:'Pasta, cooked, ready-to-eat'}:generic]}})},error:null})};return q;}};const searches=[];withLocalFoods(db,query=>[mode==='branded'&&query==='+pasta prepared'?{...generic,dataType:'Branded',description:'Pasta, cooked, ready-to-eat'}:generic],searches);
 globalThis.fetch=async(input,init)=>{const url=new URL(input),body=JSON.parse(init?.body||'{}');if(url.origin==='https://trace.invalid')return new Response(null,{status:201});assert.equal(url.origin,'http://127.0.0.1:1');const schema=body.text.format.name,request=JSON.parse(body.input[0].content[0].text);if(schema==='nutrition_estimate')return estimateReply();calls.push({schema,request});let value;
 if(schema==='closest_food'){const second=calls.filter(c=>c.schema==='closest_food').length===2;value={id:second&&mode==='recover'?'22':null,main_components:['pasta'],reason:'Compatible preparation on refinement'};}
 else{assert.equal(schema,'search_query');const refinement=request.searches_remaining===1,final=request.searches_remaining===0;if(final){assert.equal(request.retry,true);if(mode==='branded')assert.deepEqual(request.candidates,[]);}value={id:final&&mode!=='branded'?'22':null,query:refinement?((mode==='recover'||mode==='branded')?'pasta prepared':mode==='duplicate'?bare:null):null,query_food:refinement&&mode!=='none'?'pasta':null,reason:final?'Compatible prepared pasta':'Try one distinct preparation query'};}
 return Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(value)}]}]});};
 try{const result=await resolveFoodMatchDetailed(db,name,'',undefined,{approximate:true});assert.equal(calls.filter(c=>c.schema==='closest_food').length,mode==='recover'?2:1);assert.deepEqual(calls.filter(c=>c.schema==='search_query').map(c=>c.request.searches_remaining),[2,1]);assert.equal(keys.length,1);assert.equal(searches.length,(mode==='recover'||mode==='branded')?3:2);
 if(mode==='recover'){assert.equal(result.food.fdcId,22);assert.equal(scaleNutrition(result.food,100).calories,158);assert.deepEqual(result.food.approximation,{kind:'closest',basis:generic.description});}else{assert.equal(result.food,null);assert.equal(result.unavailable.code,'no_estimate');}
 }finally{globalThis.fetch=old;}
});

const greek={fdcId:41,description:'Yogurt, Greek, with oats',dataType:'Survey (FNDDS)',foodNutrients:kcal(149)};
const flip={fdcId:42,description:'ALMOND COCO LOCO GREEK YOGURT',brandOwner:'Chobani, LLC',dataType:'Branded',servingSizeUnit:'g',foodNutrients:kcal(148)};
const rival={fdcId:43,description:'COCONUT GREEK YOGURT',brandOwner:'Another Dairy',dataType:'Branded',servingSizeUnit:'g',foodNutrients:kcal(190)};
for(const [label,name,brand,packaged,expected,asked] of [
 ['takes that brand\'s packaged record','Chobani Almond Coco Loco yogurt','Chobani',[rival,flip],42,true],
 ['keeps our record when only another brand is found','Chobani Almond Coco Loco yogurt','Chobani',[rival],41,true],
 ['keeps our record while USDA is down','Chobani Almond Coco Loco yogurt','Chobani',null,41,true],
 ['never asks USDA when the name gives no brand','Greek yogurt with oats',null,[flip],41,false],
])test('a named product '+label,async()=>{
 const keys=[],offered=[],old=globalThis.fetch;
 const db={from(table){assert.equal(table,'fdc_cache');let key;const q={select(){return q},eq(_k,value){key=value;keys.push(value);return q},abortSignal(){return q},maybeSingle:async()=>packaged?{data:{fetched_at:new Date().toISOString(),response:fixtureCache({kind:'fdc-search-v3',query:key.slice(FDC_SEARCH_CACHE_KIND.length+1),payload:{foods:packaged}})},error:null}:{data:null,error:null}};return q}};withLocalFoods(db,[greek],[]);
 globalThis.fetch=async(input,init)=>{const url=new URL(input);if(url.origin==='https://trace.invalid')return new Response(null,{status:201});if(url.origin!=='http://127.0.0.1:1')return new Response('down',{status:503});
  const request=JSON.parse(JSON.parse(init.body).input[0].content[0].text);offered.push(request.candidates.map(food=>food.id));
  return Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({typical_kcal:150,brand,id:request.candidates[0].id,query:null,query_food:null,reason:'compatible'})}]}]});};
 try{const result=await resolveFoodMatchDetailed(db,name,'',undefined,{approximate:true});assert.equal(result.food.fdcId,expected);assert.equal(result.unavailable,null);assert.equal(keys.length>0,asked,'whether USDA is looked at');assert.ok(!offered.flat().includes('43'),'another brand is never offered');}
 finally{globalThis.fetch=old;}
});

test('a record is that brand only when it carries the whole brand',()=>{
 const food=(description,brandOwner,brandName)=>({fdcId:1,description,dataType:'Branded',foodNutrients:[],brandOwner,brandName});
 for(const [brand,...record] of [['Coca-Cola','COCA-COLA CLASSIC'],['7-Up','7UP LEMON LIME SODA'],["M&M's",'M&MS MILK CHOCOLATE'],['A&W','ROOT BEER','A & W Concentrate Company'],["Kellogg's",'CORN FLAKES','Kellogg Company US'],["Lay's",'CLASSIC POTATO CHIPS','Frito-Lay Company',"LAY'S"],['Dr Pepper','CHERRY SODA','Keurig Dr Pepper'],['Nestlé','NESTLE CRUNCH'],["Trader Joe's",'OAT BAR',"Trader Joe's"],['Whole Foods','OATS','Whole Foods Market, Inc.']])assert.equal(ofBrand(food(...record),brand),true,brand);
 for(const [brand,...record] of [['Coca-Cola','PEPSI COLA'],['Whole Foods','CHEESE','Kraft Foods'],['Dr Pepper','BLACK PEPPER'],['A&W','WAFER'],['Up','7UP SODA'],['',"ANYTHING"]])assert.equal(ofBrand(food(...record),brand),false,brand);
});

// Our tables hold nothing to choose from; only USDA's packaged foods, or our closest record, can answer.
async function withoutOurs({packaged,status=200,local=[],approximate}){
 const old=globalThis.fetch,schemas=[];
 const db={from(){const q={select:()=>q,eq:()=>q,abortSignal:()=>q,maybeSingle:async()=>({data:null,error:null}),upsert:()=>({error:null,abortSignal:async()=>({error:null})})};return q;}};withLocalFoods(db,local,[]);
 globalThis.fetch=async(input,init)=>{const url=new URL(input);if(url.origin==='https://trace.invalid')return new Response(null,{status:201});
  if(url.origin!=='http://127.0.0.1:1')return status===200?Response.json({foods:packaged}):new Response('internal error',{status});
  const body=JSON.parse(init.body),request=JSON.parse(body.input[0].content[0].text),schema=body.text.format.name;schemas.push(schema);
  const answer=schema==='closest_food'?{id:request.candidates[0]?.id??null,reason:'closest',typical_kcal:null,main_components:['yogurt']}:{typical_kcal:150,brand:'Chobani',id:packaged?.length&&request.candidates.length?request.candidates[0].id:null,query:null,query_food:null,reason:'compatible'};
  return Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(answer)}]}]});};
 try{return await resolveFoodMatchDetailed(db,'Chobani Greek yogurt','',undefined,{approximate}).then(result=>({result,schemas}),error=>({error,schemas}));}finally{globalThis.fetch=old;}
}
test('with nothing in our tables, another brand is refused once the name\'s brand is known',async()=>{
 assert.equal((await withoutOurs({packaged:[flip]})).result.food.fdcId,42);
 const {result}=await withoutOurs({packaged:[rival]});assert.equal(result.food,null);assert.equal(result.unavailable.code,'no_match');
});
test('whatever stops USDA, our closest record still serves; without one the error stands',async()=>{
 for(const status of [500,503,404]){
  const served=await withoutOurs({status,local:[greek],approximate:true});assert.equal(served.result?.food?.fdcId,41,`${status}: ${served.error}`);assert.ok(served.schemas.includes('closest_food'));
  const none=await withoutOurs({status,approximate:true});assert.ok(none.error,'no estimate stands in for a source that is down');
 }
});
