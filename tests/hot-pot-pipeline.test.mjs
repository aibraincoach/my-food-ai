import{createRequire}from'node:module';const real=createRequire(import.meta.url);
import {correctionSchema} from '../src/lib/prompts/spark/correct-schema.ts';
import test from'node:test';import assert from'node:assert/strict';import fs from'node:fs';import vm from'node:vm';import ts from'typescript';
import * as policy from'../src/lib/nutrition/hot-pot.ts';
import * as totals from'../src/lib/nutrition/totals.ts';
import * as nutrients from'../src/lib/fdc/nutrients.ts';
import * as leftovers from'../src/lib/pipeline/leftovers.ts';
import {resolveNutritionItems}from'../src/lib/fdc/resolve-items.ts';
import {nutritionUnavailable}from'../src/lib/nutrition/available.ts';
import {readNeedsInput}from'../src/lib/pipeline/needs-input.ts';
import * as commentMessages from '../src/lib/posts/comment-message.ts';
import {nutritionTranslator} from '../src/i18n/nutrition.ts';
import {approximationLabels}from'../src/lib/fdc/approximation-metadata.ts';
import {matchFood}from'../src/lib/fdc/match.ts';
import {createMealFoodMatcher}from'../src/lib/fdc/meal-match.ts';
import * as sourceContext from'../src/lib/mext/context.ts';
import {scaleFoodReference}from'../src/lib/mext/resolve.ts';
const food={fdcId:777,description:'Pork, loin, raw',dataType:'Foundation',foodNutrients:[{nutrientId:1008,value:100},{nutrientId:1003,value:10},{nutrientId:1004,value:4},{nutrientId:1005,value:0},{nutrientId:1079,value:0},{nutrientId:2000,value:0},{nutrientId:1093,value:5}].map(n=>({...n,nutrientName:'Fixture '+n.nutrientId,unitName:n.nutrientId===1008?'KCAL':'G'}))};
function harness(file,{caption='Hot pot',original=[],correction,resolveMatch,retain,author_locale}={}){
 const traces=[],matches=[],writes=[],sourceContexts=[];
 const dependencies={
  '@/lib/fdc/meal-match':{createMealFoodMatcher},
  '@/lib/mext/context':{...sourceContext,foodSourceContext:(...args)=>{const context=sourceContext.foodSourceContext(...args);sourceContexts.push({authorLocale:args[0],context});assert.equal(context.kind,'usda-only','English hot-pot fixtures must retain the USDA path');return context;}},
  '@/lib/mext/resolve':{scaleFoodReference,resolveFoodReference:()=>{throw Error('USDA-only hot-pot fixture must not resolve a localized reference');}},
  '@/lib/prompts/spark/correct-schema':{correctionSchema},
  '@/lib/nutrition/hot-pot':policy,'@/lib/nutrition/totals':{...totals,getCurrentItems:async()=>original},
  '@/lib/fdc/nutrients':nutrients,'@/lib/fdc/resolve-items':{resolveNutritionItems},
  '@/lib/fdc/match':{resolveFoodMatchDetailed:async(_db,name,_caption,_signal,options)=>{matches.push({name,caption:_caption,options});return resolveMatch?resolveMatch({name,caption:_caption,options}):{food,unavailable:null};},traceNutritionReuse:async()=>{},nutritionResolutionBudget:()=>AbortSignal.timeout(5000)},
  '@/lib/trace/record':{recordCall:async(_kind,request,fn)=>{const value=await fn();traces.push({request,value});return value;}},
  '@/lib/fdc/approximation-metadata':{approximationLabels},'@/lib/pipeline/leftovers':leftovers,
  '@/lib/nutrition/available':{nutritionUnavailable},'@/lib/pipeline/needs-input':{readNeedsInput},
  '@/lib/nutrition/portion':{resolvePortionNutrition:async()=>{if(retain)return retain();throw Error('Shared zero must not be retained when explicitly counted');}},
  '@/lib/meta/client':{createResponse:async()=>({status:'completed',outputText:JSON.stringify(correction)}),MetaApiError:class extends Error{}},
  './results-card':{renderResultsCard:async()=>false},'@/lib/intake/sync-item-drinks':{syncItemDrinks:async()=>{}},
  '@/lib/posts/comment-message':commentMessages,
 };
 const exports={};
 const code=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
 vm.runInNewContext(code,{exports,console,AbortSignal,Number,JSON,Map,Set,require:id=>{
  if(id==='@/lib/nutrition/fresh-match'||id==='@/lib/mext/meal-match'){
   const nested={},code=ts.transpileModule(fs.readFileSync(id==='@/lib/nutrition/fresh-match'?'src/lib/nutrition/fresh-match.ts':'src/lib/mext/meal-match.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
   new Function('require','exports',code)(name=>dependencies[name]??real(name),nested);return nested;
  }
  if(dependencies[id])return dependencies[id];
  if(id==='@/lib/worker/errors')return{ioError:message=>new Error(message)};
  if(id==='./pending-items')return{pendingNames:real('../src/lib/pipeline/pending-items.ts').pendingNames,writePendingNames:async()=>{},writePendingKcal:async()=>{}};
  if(id==='@/lib/pipeline/history-budget')return{boundedHistory:rows=>rows};
  if(id==='./recompute')return{default:async()=>{throw Error('Correction replay must not recompute');}};
  if(id==='@/lib/trace/batch')return{flushJobTraces:async()=>{}};
  if(id==='./wine')return real('../src/lib/pipeline/wine.ts');
  if(id==='./cocktail')return real('../src/lib/pipeline/cocktail.ts');
  return real(id);
 }});
 const db={from:table=>{const query={select(){return this;},eq(){return this;},abortSignal(){return this;},order(){return this;},single:async()=>({data:{caption,...(author_locale===undefined?{}:{author_locale})},error:null}),then(resolve){return Promise.resolve({data:table==='post_media'?[]:null,error:null}).then(resolve);}};return query;},
 rpc:async(name,args)=>{writes.push({name,args});return{data:false,error:null};}};
 return{exports,db,traces,matches,writes,sourceContexts};
}
test('actual persist pipeline publishes zero shared rows,30g thin pork and one consistent total without sauce lookups',async()=>{
 const original={...policy.sharedNutrition('broth'),id:'old-broth',name:'Broth',source_ref:'777',calories:25};
 const h=harness('src/lib/pipeline/persist.ts',{original:[original]});
 const captionOnly=[{name:'Pork for shabu',portionText:'2 thin slices',portionGrams:70,confidence:1},...['Broth','Shabu sauce','Dipping sauce'].map(name=>({name,portionText:'100 g',portionGrams:100,confidence:1}))];
 await h.exports.persistAnalysis(h.db,{postId:'fixture',regions:[],captionOnly,summary:'model numbers ignored'});
 const persisted=h.writes.find(row=>row.name==='persist_analysis_with_facts').args;
 assert.equal(persisted.p_items.length,4);assert.equal(persisted.p_items[0].portion_grams,30);
 assert.equal(persisted.p_items[0].nutrition.calories,30);assert.equal(persisted.p_items[0].nutrition.record_description,food.description);assert.equal(persisted.p_items[0].nutrition.record_data_type,food.dataType);assert.match(commentMessages.formatCommentMessage(persisted.p_message,nutritionTranslator('en'),'en'),/Consumed: 30 kcal/);
 for(const row of persisted.p_items.slice(1)){assert.equal(row.portion_text,'100 g');assert.equal(row.nutrition.calories,0);assert.ok(policy.sharedPotMarker(row.nutrition.source_ref));}
 assert.equal(policy.sharedPotMarker(persisted.p_items[1].nutrition.source_ref).original.source_ref,'777');
 assert.deepEqual(h.matches.map(v=>v.name),['Pork for shabu']);
 assert.equal(h.traces.find(v=>v.request.name==='Pork for shabu').value.modelGrams,70);
});
for(const body of ['I drank some of the broth','I drank all of the broth','I had the broth'])test('actual caption '+body+' resolves the model portion without a shared marker',async()=>{
 const h=harness('src/lib/pipeline/persist.ts',{caption:'Hot pot. '+body});
 await h.exports.persistAnalysis(h.db,{postId:'fixture',regions:[],captionOnly:[{name:'Broth',portionText:'30 g consumed',portionGrams:30,confidence:1}],summary:'ignored'});
 const row=h.writes.find(v=>v.name==='persist_analysis_with_facts').args.p_items[0];
 assert.equal(h.matches.length,1);assert.equal(row.portion_grams,30);assert.equal(row.nutrition.calories,30);assert.equal(policy.sharedPotMarker(row.nutrition.source_ref),null);
});
for(const [name,body]of[['Shabu sauce','count the sauce'],['Broth','I drank the broth'],['Broth','I drank some of the broth'],['Broth','I drank all of the broth'],['Shabu sauce','I had some of the sauce']])test('actual correction '+body+' re-resolves and clears marker despite model keep flag',async()=>{
 const n=policy.sharedNutrition(name==='Broth'?'broth':'sauce',{source_ref:'777',calories:30});
 const old={...n,id:'kept',name,portion_text:'30 g',portion_grams:30,box:null,mask_path:null,source:'model'};
 const correction={items:[{name,portion_text:'30 g',portion_grams:30,region_index:0,keep:'kept'}],reply:'counted',needs_input:null};
 const h=harness('src/lib/worker/jobs/correct.ts',{correction});
 const result=await h.exports.replayCorrection(h.db,'fixture',[old],[{author:'user',body}]);
 assert.equal(h.matches.length,1);assert.equal(result.rows[0].nutrition.source_ref,'777');
 assert.equal(result.rows[0].nutrition.calories,30);assert.equal(policy.sharedPotMarker(result.rows[0].nutrition.source_ref),null);
 assert.equal(old.calories,0,'prior snapshot remains unchanged');
});
test('the actual single matcher filters belly before choosing lean and retains its rejection reason',async()=>{
 const belly={...food,fdcId:999,description:'Pork, belly, raw'};
 let candidates;
 const result=await matchFood('Pork for shabu','',{search:async()=>[belly,food],choose:async(_n,_c,foods)=>{candidates=foods;return{id:777,query:null,reason:'lean reference'};}});
 assert.deepEqual(candidates.map(f=>f.fdcId),[777]);assert.equal(result.food.fdcId,777);assert.match(result.reason,/hot-pot:/);
});

test('explicit quantity corrections in English and Japanese replace shared zero with the consumed portion',async t=>{
 for(const [name,body]of[
  ['Broth','I drank 100 g of the broth'],['Broth','I drank100g of the broth'],
  ['Broth','I consumed 100 ml of broth'],['Shabu sauce','I ate 20 g of the dipping sauce'],
  ['Broth','スープを100g飲んだ'],['Broth','100gのスープを飲みました'],
  ['Broth','スープ100gを飲みました'],['Broth','スープを１００ｇ飲みました'],['Shabu sauce','つけだれを20g食べた'],
  ['Shabu sauce','たれを20g摂取しました'],
 ])await t.test(body,async()=>{
  const grams=name==='Broth'?100:20,n=policy.sharedNutrition(name==='Broth'?'broth':'sauce');
  const old={...n,id:'kept',name,portion_text:'30 g',portion_grams:30,box:null,mask_path:null,source:'model'};
  const correction={items:[{name,portion_text:grams+' g consumed',portion_grams:grams,region_index:0,keep:null}],reply:'counted',needs_input:null};
  const h=harness('src/lib/worker/jobs/correct.ts',{correction});
  const result=await h.exports.replayCorrection(h.db,'fixture',[old],[{author:'user',body}]);
  const row=result.rows[0];
  assert.equal(h.matches.length,1,body);assert.equal(row.portion_grams,grams,body);
  assert.equal(row.nutrition.calories,grams,body);assert.equal(policy.sharedPotMarker(row.nutrition.source_ref),null,body);
  assert.equal(old.calories,0,'previous shared snapshot survives '+body);
 });
});
test('explicit quantity negatives and future intentions in both languages retain shared zero despite model nutrients',async()=>{
 for(const body of["I didn't drink 100 g of the broth",'I did not consume 100ml of broth','I will drink 100 g of the broth',
  'I will count 100 g of the broth','スープを100g飲まなかった','スープを100g飲んでいない','スープを100g飲みませんでした',
  'これからスープを100g飲みます','スープを100g飲む予定です','スープを100g飲みたい','スープを100g飲んだら','スープを100g飲みましたか？',
 ]){
  const old={...policy.sharedNutrition('broth'),id:'kept',name:'Broth',portion_text:'100 g',portion_grams:100,box:null,mask_path:null,source:'model'};
  const correction={items:[{name:'Broth',portion_text:'100 g',portion_grams:100,region_index:0,keep:null}],reply:'corrected',needs_input:null};
  const h=harness('src/lib/worker/jobs/correct.ts',{correction});
  const result=await h.exports.replayCorrection(h.db,'fixture',[old],[{author:'user',body}]);
  assert.equal(h.matches.length,0,body);assert.equal(result.rows[0].nutrition.calories,0,body);
  assert.ok(policy.sharedPotMarker(result.rows[0].nutrition.source_ref),body);
 }
});

for(const name of ['Broth','Shabu sauce'])test('excluding counted '+name+' keeps policy zero through recorded leftovers',async()=>{
 const old={id:'kept',name,portion_text:'80 g',portion_grams:80,calories:40,protein_g:4,carbs_g:2,fat_g:1,fibre_g:0,sugar_g:0,sodium_mg:20,micronutrients:[],source_ref:'777',not_eaten_grams:20,not_eaten_calories:10,not_eaten_count_text:'20 g',box:null,mask_path:null,source:'model'};
 const correction={items:[{name,portion_text:'100 g',portion_grams:100,region_index:0,keep:'kept'}],reply:'excluded',needs_input:null};
 const body=name==='Broth'?"I didn't drink the broth":"Don't count the sauce";
 const h=harness('src/lib/worker/jobs/correct.ts',{caption:'Hot pot. I drank the broth and I ate the sauce.',correction});
 const result=await h.exports.replayCorrection(h.db,'fixture',[old],[{author:'user',body}]);
 const row=result.rows[0];assert.equal(row.nutrition.calories,0);assert.ok(policy.sharedPotMarker(row.nutrition.source_ref));
 assert.equal(row.portion_grams,80);assert.equal(row.not_eaten_grams,20);assert.equal(row.not_eaten_count_text,'20 g');
 assert.equal(old.calories,40);assert.equal(h.matches.length,0);
});
test('ordinary unchanged counted broth retains exact consumed nutrition and leftovers',async()=>{
 const old={id:'kept',name:'Broth',portion_text:'80 g',portion_grams:80,calories:40,protein_g:4,carbs_g:2,fat_g:1,fibre_g:0,sugar_g:0,sodium_mg:20,micronutrients:[],source_ref:'777',not_eaten_grams:20,not_eaten_calories:10,not_eaten_count_text:'20 g',box:null,mask_path:null,source:'model'};
 const correction={items:[{name:'Broth',portion_text:'100 g',portion_grams:100,region_index:0,keep:'kept'}],reply:'unchanged',needs_input:null};
 const h=harness('src/lib/worker/jobs/correct.ts',{caption:'Hot pot. I drank the broth.',correction});
 const row=(await h.exports.replayCorrection(h.db,'fixture',[old],[{author:'user',body:'Keep the broth as recorded.'}])).rows[0];
 assert.equal(row.nutrition.calories,40);assert.equal(row.nutrition.source_ref,'777');assert.equal(row.portion_grams,80);assert.equal(row.not_eaten_grams,20);assert.equal(h.matches.length,0);
});
test('explicitly counting shared zero with leftovers resolves fresh then deducts once',async()=>{
 const old={...policy.sharedNutrition('broth'),id:'kept',name:'Broth',portion_text:'80 g',portion_grams:80,not_eaten_grams:20,not_eaten_calories:0,not_eaten_count_text:'20 g',box:null,mask_path:null,source:'model'};
 const correction={items:[{name:'Broth',portion_text:'100 g',portion_grams:100,region_index:0,keep:'kept'}],reply:'counted',needs_input:null};
 const h=harness('src/lib/worker/jobs/correct.ts',{correction});
 const row=(await h.exports.replayCorrection(h.db,'fixture',[old],[{author:'user',body:'I drank the broth'}])).rows[0];
 assert.equal(h.matches.length,1);assert.equal(row.portion_grams,80);assert.equal(row.not_eaten_grams,20);assert.equal(row.nutrition.calories,80);assert.equal(policy.sharedPotMarker(row.nutrition.source_ref),null);
});
for(const [name,cut,description]of [['Pork for shabu','pork belly','Pork, belly, raw'],['Beef for shabu','beef short plate','Beef, short plate, raw']])test('actual correction forwards explicit '+cut+' clarification to matcher policy',async()=>{
 const correction={items:[{name,portion_text:'100 g',portion_grams:100,region_index:null,keep:null}],reply:'clarified',needs_input:null};
 const h=harness('src/lib/worker/jobs/correct.ts',{correction,retain:()=>null,resolveMatch:({name,caption,options})=>{
  assert.equal(policy.thinPotRecordReason({name,portionText:options.portionText},{caption,names:options.mealNames},description),null,'explicit user cut must reach the actual matcher policy');
  return{food:{...food,description},unavailable:null};
 }});
 const row=(await h.exports.replayCorrection(h.db,'fixture',[],[{author:'user',body:'It was '+cut+'.'}])).rows[0];
 assert.equal(h.matches.length,1);assert.match(h.matches[0].caption,new RegExp(cut));assert.equal(row.nutrition.calories,100);
 assert.ok(policy.thinPotRecordReason({name,portionText:'100 g'},{caption:'Hot pot',names:[name]},description),'unnamed belly/plate remains refused');
});
for(const alreadyExcluded of [false,true])test('fully uneaten '+(alreadyExcluded?'excluded':'counted')+' broth keeps known policy zero after exclusion',async()=>{
 const prior={id:'kept',name:'Broth',portion_text:'0 g',portion_grams:0,calories:0,protein_g:0,carbs_g:0,fat_g:0,fibre_g:0,sugar_g:0,sodium_mg:0,micronutrients:[],source_ref:'777',not_eaten_grams:100,not_eaten_calories:50,not_eaten_count_text:'all',box:null,mask_path:null,source:'model',...(alreadyExcluded?policy.sharedNutrition('broth'):{} )};
 const correction={items:[{name:'Broth',portion_text:'100 g',portion_grams:100,region_index:0,keep:'kept'}],reply:'excluded',needs_input:null};
 const h=harness('src/lib/worker/jobs/correct.ts',{caption:'Hot pot. I drank the broth.',correction});
 const row=(await h.exports.replayCorrection(h.db,'fixture',[prior],[{author:'user',body:"I did not drink the broth"}])).rows[0];
 assert.equal(row.portion_grams,0);assert.equal(row.not_eaten_grams,100);assert.equal(row.nutrition.calories,0);assert.equal(row.nutrition.protein_g,0);assert.ok(policy.sharedPotMarker(row.nutrition.source_ref));assert.equal(h.matches.length,0);
});
for(const name of ['Pork for shabu','Beef for shabu'])test('actual correction preserves explicitly entered50g instead of slice estimate: '+name,async()=>{
 const correction={items:[{name,portion_text:'2 thin slices',portion_grams:50,region_index:null,keep:null}],reply:'weighed',needs_input:null};
 const h=harness('src/lib/worker/jobs/correct.ts',{correction});
 const row=(await h.exports.replayCorrection(h.db,'fixture',[],[{author:'user',body:'The '+name+' was 50 g.'}])).rows[0];
 assert.equal(row.portion_grams,50);assert.equal(row.nutrition.calories,50);
});
for(const name of ['Pork for shabu','Beef for shabu'])test('newer correction50g replaces original caption100g for '+name,async()=>{
 const meat=name.startsWith('Pork')?'pork':'beef';
 const correction={items:[{name,portion_text:'2 thin slices',portion_grams:50,region_index:null,keep:null}],reply:'weighed',needs_input:null};
 const h=harness('src/lib/worker/jobs/correct.ts',{caption:'Hot pot. 100 g '+meat,correction});
 const row=(await h.exports.replayCorrection(h.db,'fixture',[],[{author:'user',body:'The '+meat+' was 75 g.'},{author:'user',body:'The '+meat+' was 50 g.'}])).rows[0];
 assert.equal(row.portion_grams,50);assert.equal(row.nutrition.calories,50);
});
test('unrelated correction mass does not replace scoped original pork mass',async()=>{
 const correction={items:[{name:'Pork for shabu',portion_text:'2 thin slices',portion_grams:100,region_index:null,keep:null}],reply:'corrected rice',needs_input:null};
 const h=harness('src/lib/worker/jobs/correct.ts',{caption:'Hot pot. 100 g pork',correction});
 const row=(await h.exports.replayCorrection(h.db,'fixture',[],[{author:'user',body:'The rice was 200 g.'}])).rows[0];
 assert.equal(row.portion_grams,100);assert.equal(row.nutrition.calories,100);
});
for(const earlierCorrection of [false,true])test('mixed meat mention and rice weight cannot shadow '+(earlierCorrection?'prior correction':'caption')+' meat mass',async()=>{
 const correction={items:[{name:'Pork for shabu',portion_text:'2 thin slices',portion_grams:70,region_index:null,keep:null}],reply:'corrected rice',needs_input:null};
 const h=harness('src/lib/worker/jobs/correct.ts',{caption:'Hot pot. 100 g pork',correction});
 const history=[...(earlierCorrection?[{author:'user',body:'The pork was 50 g.'}]:[]),{author:'user',body:'The pork was lean, and the rice was 200 g.'}];
 const row=(await h.exports.replayCorrection(h.db,'fixture',[],history)).rows[0];
 assert.equal(row.portion_grams,earlierCorrection?50:100);assert.equal(row.nutrition.calories,earlierCorrection?50:100);
});

// Request locale is required at creation. Stored legacy posts may still have NULL
// or omit author_locale; neither changes these pre-MEXT USDA numeric contracts.
// This existing synthetic food declares sodium as 5 G/100g: 30g contains 1500mg.
for(const [label,author_locale]of[['new English post','en'],['stored NULL post',null],['stored omitted locale post',undefined]]){
 test(label+': actual persist keeps shared zero and the old thin-pork numeric trace',async()=>{
  const h=harness('src/lib/pipeline/persist.ts',{author_locale});
  await h.exports.persistAnalysis(h.db,{postId:'fixture',regions:[],captionOnly:[
   {name:'Pork for shabu',portionText:'2 thin slices',portionGrams:70,confidence:1},
   {name:'Broth',portionText:'100 g',portionGrams:100,confidence:1},
  ],summary:'model numbers ignored'});
  const saved=h.writes.find(row=>row.name==='persist_analysis_with_facts').args;
  const pork=saved.p_items[0],broth=saved.p_items[1];
  assert.equal(pork.portion_grams,30);
  for(const [key,value]of Object.entries({calories:30,protein_g:3,fat_g:1.2,carbs_g:0,fibre_g:0,sugar_g:0,sodium_mg:1500}))assert.equal(pork.nutrition[key],value,key);
  assert.equal(pork.nutrition.source_ref,'777');assert.equal(pork.nutrition.record_description,food.description);
  assert.equal(broth.portion_grams,100);assert.equal(broth.nutrition.calories,0);assert.ok(policy.sharedPotMarker(broth.nutrition.source_ref));
  assert.deepEqual(h.matches.map(row=>row.name),['Pork for shabu']);
  const trace=h.traces.find(row=>row.request.name==='Pork for shabu');assert.equal(trace.value.modelGrams,70);assert.equal(trace.value.grams,30);
  assert.match(commentMessages.formatCommentMessage(saved.p_message,nutritionTranslator('en'),'en'),/Consumed: 30 kcal/);
  assert.equal(h.sourceContexts.length,1);assert.equal(h.sourceContexts[0].authorLocale,author_locale);assert.equal(h.sourceContexts[0].context.kind,'usda-only');
 });
 test(label+': actual consumed broth keeps the old USDA quantity and nutrients',async()=>{
  const h=harness('src/lib/pipeline/persist.ts',{author_locale,caption:'Hot pot. I drank some of the broth'});
  await h.exports.persistAnalysis(h.db,{postId:'fixture',regions:[],captionOnly:[{name:'Broth',portionText:'30 g consumed',portionGrams:30,confidence:1}],summary:'ignored'});
  const saved=h.writes.find(row=>row.name==='persist_analysis_with_facts').args,row=saved.p_items[0];
  assert.equal(row.portion_grams,30);assert.equal(row.portion_text,'30 g consumed');
  for(const [key,value]of Object.entries({calories:30,protein_g:3,fat_g:1.2,carbs_g:0,fibre_g:0,sugar_g:0,sodium_mg:1500}))assert.equal(row.nutrition[key],value,key);
  assert.equal(row.nutrition.source_ref,'777');assert.equal(policy.sharedPotMarker(row.nutrition.source_ref),null);assert.equal(row.nutrition.record_description,food.description);assert.equal(row.nutrition.record_data_type,food.dataType);
  assert.deepEqual(h.matches.map(row=>row.name),['Broth']);assert.equal(h.traces.length,0,'explicit intake needs no shared-zero or thin-slice adjustment');
  assert.match(commentMessages.formatCommentMessage(saved.p_message,nutritionTranslator('en'),'en'),/Consumed: 30 kcal/);
  assert.equal(h.sourceContexts.length,1);assert.equal(h.sourceContexts[0].authorLocale,author_locale);assert.equal(h.sourceContexts[0].context.kind,'usda-only');
 });
}

// #1818, #1817: the same path for meat seen raw and cooked, and for food still in its shell.
test('actual persist counts raw meat beside the same meat cooked once',async()=>{
 const h=harness('src/lib/pipeline/persist.ts',{caption:'Table grill'});
 await h.exports.persistAnalysis(h.db,{postId:'fixture',regions:[],captionOnly:['Raw beef slices','Grilled beef slices'].map(name=>({name,portionText:'200 g',portionGrams:200,confidence:1})),summary:'ignored'});
 const [raw,cooked]=h.writes.find(row=>row.name==='persist_analysis_with_facts').args.p_items;
 assert.equal(raw.nutrition.calories,0);assert.equal(policy.sharedPotMarker(raw.nutrition.source_ref).kind,'raw');assert.equal(cooked.nutrition.calories,200);assert.deepEqual(h.matches.map(row=>row.name),['Grilled beef slices']);
});
test('actual correction counts the raw meat once the person says it was eaten',async()=>{
 const old=['Raw beef slices','Grilled beef slices'].map((name,index)=>({...(index?{calories:200,protein_g:20,carbs_g:0,fat_g:4,fibre_g:0,sugar_g:0,sodium_mg:0,micronutrients:[],source_ref:'777'}:policy.sharedNutrition('raw')),id:'i'+index,name,portion_text:'200 g',portion_grams:200,box:null,mask_path:null,source:'model'}));
 const correction={items:old.map((item,region_index)=>({name:item.name,portion_text:'200 g',portion_grams:200,region_index,keep:item.id})),reply:'counted',needs_input:null};
 for(const [body,calories] of [['I ate the raw beef too',200],['The kimchi was small',0],['I ate raw cabbage too',0]]){const h=harness('src/lib/worker/jobs/correct.ts',{correction});assert.equal((await h.exports.replayCorrection(h.db,'fixture',old,[{author:'user',body}])).rows[0].nutrition.calories,calories,body);}
});
test('raw meat counts again when the cooked meat is taken out of the meal',async()=>{
 const old=[{...policy.sharedNutrition('raw'),id:'i0',name:'Raw beef slices',portion_text:'200 g',portion_grams:200,box:null,mask_path:null,source:'model'}];
 const h=harness('src/lib/worker/jobs/correct.ts',{correction:{items:[{name:'Raw beef slices',portion_text:'200 g',portion_grams:200,region_index:0,keep:'i0'}],reply:'ok',needs_input:null}});
 assert.equal((await h.exports.replayCorrection(h.db,'fixture',old,[{author:'user',body:'Remove the grilled beef'}])).rows[0].nutrition.calories,200);
});
test('actual persist gives food in its shell no number unless the shell was left out',async()=>{
 for(const [inediblePart,calories,ref] of [[null,null,/^unavailable:edible_weight_unknown:/],['shell',60,/^777$/],[undefined,60,/^777$/]])for(const where of ['caption','photo']){
  const h=harness('src/lib/pipeline/persist.ts',{caption:'Lunch'}),item={name:'Whelks in shell',portionText:'6 whelks in shell',portionGrams:60,confidence:1,...(inediblePart===undefined?{}:{inediblePart})};
  await h.exports.persistAnalysis(h.db,{postId:'fixture',regions:where==='photo'?[{index:0,box:null,maskPath:null,item}]:[],captionOnly:where==='photo'?[]:[item],summary:'ignored'});
  const row=h.writes.find(write=>write.name==='persist_analysis_with_facts').args.p_items[0];assert.equal(row.nutrition.calories,calories,where+inediblePart);assert.match(row.nutrition.source_ref,ref);
 }
});
test('an unrelated correction leaves the unknown weight unknown',async()=>{
 const old=[{calories:null,protein_g:null,carbs_g:null,fat_g:null,fibre_g:null,sugar_g:null,sodium_mg:null,micronutrients:[],source_ref:'unavailable:edible_weight_unknown:',id:'i0',name:'Whelks in shell',portion_text:'6 whelks in shell',portion_grams:200,box:null,mask_path:null,source:'model'}];
 const h=harness('src/lib/worker/jobs/correct.ts',{correction:{items:[{name:'Whelks in shell',portion_text:'6 whelks in shell',portion_grams:200,region_index:0,keep:'i0'}],reply:'ok',needs_input:null}});
 assert.equal((await h.exports.replayCorrection(h.db,'fixture',old,[{author:'user',body:'It was lunch'}])).rows[0].nutrition.calories,null);assert.equal(h.matches.length,0);
});
