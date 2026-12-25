import {pendingNames} from '../src/lib/pipeline/pending-items.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import {createRequire} from 'node:module';
import {MetaApiError} from '../src/lib/meta/client.ts';
import {scaleNutrition} from '../src/lib/fdc/nutrients.ts';
const real=createRequire(import.meta.url);
const food={fdcId:7,description:'Rice, white, cooked',dataType:'SR Legacy',foodNutrients:[{nutrientId:1008,nutrientName:'Energy',value:130,unitName:'KCAL'},{nutrientId:1003,nutrientName:'Protein',value:2.5,unitName:'G'}]};
const match={food,unavailable:null,resolution:{source:'selected',name:'rice',matcherVersion:'fdc-reference-v9',reference:'7'}};
function fixture(names){
 const calls=[],reuses=[],pending=[],writes=[],exports={};
 const named={postId:'post',regions:[],captionOnly:names.map((name,i)=>({name,portionGrams:i===0?150:80,portionText:'one serving',confidence:0.9})),summary:'Rice',identification:{model:'fixture',host:'meta',openFailed:false}};
 const code=ts.transpileModule(fs.readFileSync('src/lib/pipeline/persist.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const dependency=id=>{
  if(id==='./match')return dependency('@/lib/fdc/match');if(id==='./nutrients')return real('../src/lib/fdc/nutrients.ts');
  if(id==='@/lib/fdc/meal-match'){const matcherExports={};new Function('require','exports',ts.transpileModule(fs.readFileSync('src/lib/fdc/meal-match.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(dependency,matcherExports);return matcherExports;}
  if(id==='@/lib/fdc/match')return{nutritionResolutionBudget:()=>AbortSignal.timeout(1000),resolveFoodMatchDetailed:async(...args)=>{calls.push(args);await new Promise(resolve=>setImmediate(resolve));return match;},traceNutritionReuse:async(...args)=>reuses.push(args)};
  if(id==='./pending-items')return{pendingNames,writePendingNames:async()=>{},writePendingKcal:async(_admin,_post,index,kcal)=>pending.push([index,kcal])};
  if(id==='@/lib/intake/sync-item-drinks')return{syncItemDrinks:async()=>{}};
  if(id==='./wording')return{safeSummary:async()=>'Rice'};
  if(id==='./cocktail')return real('../src/lib/pipeline/cocktail.ts');
  if(id==='./wine')return real('../src/lib/pipeline/wine.ts');
  return real(id);
 };new Function('require','exports',code)(dependency,exports);
 const admin={from(){return{select(){return this;},eq(){return this;},abortSignal(){return this;},single:async()=>({data:{caption:'meal caption'},error:null,status:200})};},async rpc(name,args){writes.push({name,args});return{data:false,error:null};}};
 return {named,admin,calls,reuses,pending,writes,persist:exports.persistAnalysis};
}
const values=n=>[n.calories,n.protein_g,n.carbs_g,n.fat_g,n.fibre_g,n.sugar_g,n.sodium_mg,n.micronutrients,n.source_ref];
const scaledValues=n=>[n.calories,n.proteinG,n.carbsG,n.fatG,n.fibreG,n.sugarG,n.sodiumMg,n.micronutrients,n.sourceRef];
for(const names of[['rice','rice'],['rice',' rice ']])test('real persistence shares one parallel match and keeps independently scaled bytes: '+JSON.stringify(names),async()=>{
 const f=fixture(names);await f.persist(f.admin,f.named,undefined,'job');
 const rows=f.writes.find(x=>x.name==='persist_analysis_with_facts').args.p_items;
 assert.equal(JSON.stringify(rows.map(row=>values(row.nutrition))),JSON.stringify([150,80].map(grams=>scaledValues(scaleNutrition(food,grams,null)))),'same numbers as the previous two independent scale calls');
 assert.deepEqual(rows.map(row=>row.portion_grams),[150,80]);assert.deepEqual(rows.map(row=>row.name),names);assert.deepEqual(f.pending.sort((a,b)=>a[0]-b[0]),[[0,195],[1,104]]);
 assert.equal(f.calls.length,1,'one search/choice decision shared by parallel lanes');assert.equal(f.reuses.length,1);assert.equal(f.reuses[0][2],'shared');
});
test('trimmed comparison remains case-sensitive: rice and Rice use two decisions',async()=>{
 const f=fixture(['rice','Rice ']);await f.persist(f.admin,f.named,undefined,'job');assert.equal(f.calls.length,2);assert.equal(f.reuses.length,0);
});

import {createMealFoodMatcher} from '../src/lib/fdc/meal-match.ts';
import {resolveNutritionItems} from '../src/lib/fdc/resolve-items.ts';
test('different captions and options have separate match decisions; the promise cache is scoped to one meal',async()=>{
 const calls=[],reuses=[];const resolve=async(...args)=>{calls.push(args);return match;};
 const make=()=>createMealFoodMatcher({},resolve,async(...args)=>reuses.push(args));
 const matcher=make(),signal=AbortSignal.timeout(1000);
 await Promise.all([matcher('rice','same',signal,{approximate:true}),matcher('rice','same',signal,{approximate:true,allowVolume:true}),matcher('rice','different',signal,{approximate:true}),matcher('rice','same',signal,{approximate:false})]);
 assert.equal(calls.length,4);assert.equal(reuses.length,0);
 await matcher(' rice ','same',signal,{approximate:true,allowVolume:false});assert.equal(calls.length,4);assert.equal(reuses.length,1);
 await make()('rice','same',signal,{approximate:true});assert.equal(calls.length,5,'new meal does not reuse another operation');
});
test('a shared failure fails the whole meal without a second lookup or a partial result',async()=>{
 const failure=Error('scripted match failure');let calls=0;
 const matcher=createMealFoodMatcher({},async()=>{calls++;await new Promise(resolve=>setImmediate(resolve));throw failure;},async()=>{throw Error('must not trace a failed reuse');});
 await assert.rejects(resolveNutritionItems(['rice','rice'],AbortSignal.timeout(1000),(name,_i,signal)=>matcher(name,'meal',signal,{approximate:true})),error=>error===failure);
 assert.equal(calls,1);
});
test('an already aborted meal starts no match',async()=>{
 let calls=0;const controller=new AbortController();controller.abort(Error('cancelled'));
 const matcher=createMealFoodMatcher({},async()=>{calls++;return match;},async()=>{});
 await assert.rejects(matcher('rice','meal',controller.signal,{approximate:true}),error=>error instanceof MetaApiError&&error.status===503&&error.message==='Food resolution budget was exhausted.');assert.equal(calls,0);
});

import {traceContext} from '../src/lib/trace/context.ts';
import {traceNutritionReuse} from '../src/lib/fdc/match.ts';
test('the real trace records the second item as shared without another provider call',async()=>{
 let calls=0;const rows=[];
 await traceContext.run({postId:'post',traceRows:rows},async()=>{
  const matcher=createMealFoodMatcher({},async()=>{calls++;return match;},traceNutritionReuse);
  await Promise.all([matcher('rice','meal',AbortSignal.timeout(1000),{approximate:true}),matcher('rice','meal',AbortSignal.timeout(1000),{approximate:true})]);
 });
 assert.equal(calls,1);assert.equal(rows.length,1);assert.equal(rows[0].kind,'fdc');
 const request=JSON.parse(rows[0].request_text);assert.equal(request.event,'nutrition_reuse');assert.equal(request.source,'shared');assert.equal(request.name,'rice');
 const response=JSON.parse(rows[0].response_text);assert.equal(response.source_ref,'7');assert.equal(rows[0].fdc_id,7);
});

test('shared reuse retains the same estimate or unavailable source reference as scaling',async()=>{
 for(const current of [
  {food:{...food,fdcId:0,approximation:{kind:'estimate',basis:'scripted estimate'}},unavailable:null},
  {food:null,unavailable:{code:'no_match',detail:'No compatible reference'}}
 ]){
  const reuses=[];const matcher=createMealFoodMatcher({},async()=>current,async(...args)=>reuses.push(args));
  const signal=new AbortController().signal;
  await matcher('rice','meal',signal);await matcher('rice','meal',signal);
  assert.equal(reuses[0][1].source_ref,scaleNutrition(current.food,null,current.unavailable).sourceRef);
 }
});
test('abort after awaiting a shared match keeps the food-budget API error contract',async()=>{
 const controller=new AbortController();let finish;
 const pending=new Promise(resolve=>{finish=resolve;});
 const matcher=createMealFoodMatcher({},async()=>pending,async()=>{throw Error('No trace after abort');});
 const first=matcher('rice','meal',controller.signal);
 const reused=matcher('rice','meal',controller.signal);
 controller.abort(Error('custom reason'));finish(match);
 await first;
 await assert.rejects(reused,error=>error instanceof MetaApiError&&error.status===503&&error.message==='Food resolution budget was exhausted.');
});

test('hot-pot portion and meal context keep incompatible matches out of the same cache entry',async()=>{
 const calls=[],reuse=[];
 const matcher=createMealFoodMatcher({},async(...args)=>{calls.push(args);return match;},async(...args)=>reuse.push(args));
 const signal=AbortSignal.timeout(1000);
 const options={approximate:true,portionText:'2 thin slices',mealNames:['Pork','Broth']};
 await matcher('Pork','Hot pot',signal,options);
 await matcher('Pork','Hot pot',signal,{...options,portionText:'100 g'});
 await matcher('Pork','Hot pot',signal,{...options,mealNames:['Pork']});
 await matcher('Pork','Hot pot',signal,{...options,mealNames:['Pork','Broth']});
 assert.equal(calls.length,3);assert.equal(reuse.length,1);
});
