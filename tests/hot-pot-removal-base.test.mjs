import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import ts from 'typescript';import{createRequire}from'node:module';
import {createMealFoodMatcher} from '../src/lib/fdc/meal-match.ts';
import * as sourceContext from '../src/lib/mext/context.ts';
import {scaleFoodReference} from '../src/lib/mext/resolve.ts';
const real=createRequire(import.meta.url),food={fdcId:7,description:'Pork, loin, raw',dataType:'Foundation',foodNutrients:[{nutrientId:1008,nutrientName:'Energy',value:100,unitName:'KCAL'}]};
test('removal rebuild shares fresh pot policy: broth excluded and thin pork30g, metadata and resolution retained',async()=>{
 const named={regions:[],captionOnly:[{name:'Broth',portionText:'100 g',portionGrams:100},{name:'Pork for shabu',portionText:'2 thin slices',portionGrams:70}],identification:{model:'fixture',host:'meta',openFailed:false}};
 const matches=[],facts={source:'selected',name:'Pork for shabu',matcherVersion:'fdc-reference-v10',reference:'7'};
 function load(file){const exports={},code=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;new Function('require','exports',code)(dependency,exports);return exports;}
 function dependency(name){
  if(name==='@/lib/mext/meal-match')return load('src/lib/mext/meal-match.ts');
  if(name==='@/lib/fdc/meal-match')return{createMealFoodMatcher};
  if(name==='@/lib/mext/context')return{...sourceContext,foodSourceContext:(...args)=>{const context=sourceContext.foodSourceContext(...args);assert.equal(context.kind,'usda-only','English removal fixture must retain the USDA path');return context;}};
  if(name==='@/lib/mext/resolve')return{scaleFoodReference,resolveFoodReference:()=>{throw Error('USDA-only removal fixture must not resolve a localized reference');}};
  if(name==='@/lib/pipeline/analyze')return{analyzePost:async()=>named};
  if(name==='@/lib/fdc/match')return{nutritionResolutionBudget:()=>AbortSignal.timeout(1000),resolveFoodMatchDetailed:async(_db,name,_caption,_signal,options)=>{matches.push({name,options});return{food,unavailable:null,resolution:facts};}};
  if(name==='@/lib/nutrition/fresh-match')return load('src/lib/nutrition/fresh-match.ts');
  if(name==='@/lib/trace/record')return{recordCall:async(_kind,_args,fn)=>fn()};return real(name);
 }
 const admin={from(){return{select(){return this;},eq(){return this;},abortSignal(){return this;},single:async()=>({data:{caption:'Hot pot'},error:null,status:200})};}};
 const base=await load('src/lib/worker/removal-analysis-base.ts').freshRemovalAnalysisBase(admin,'post','job',['food']);
 // #2020: a question beside named foods, such as a bottle's size, doesn't fail the rebuilt meal; no food at all does.
 const rebuild=()=>load('src/lib/worker/removal-analysis-base.ts').freshRemovalAnalysisBase(admin,'post','job',['food']);
 named.needsInput={question:'Which size was the bottle?',short:'Clarification needed',options:['320 ml','620 ml']};assert.equal((await rebuild()).rows.length,2);
 const foods=named.captionOnly;named.captionOnly=[];await assert.rejects(rebuild(),/clarification/);named.captionOnly=foods;matches.length=1;
 assert.deepEqual(matches.map(m=>m.name),['Pork for shabu']);assert.equal(base.rows[0].nutrition.calories,0);assert.match(base.rows[0].nutrition.source_ref,/^shared-pot:v1:/);assert.equal(base.rows[0].nutrition.record_description,null);
 const pork=base.rows[1];assert.equal(pork.portion_grams,30);assert.equal(pork.nutrition.calories,30);assert.equal(pork.nutrition.record_description,food.description);assert.equal(pork.nutrition.record_data_type,food.dataType);assert.deepEqual(pork.nutrition.resolution,facts);
 assert.deepEqual(matches[0].options.mealNames,['Broth','Pork for shabu']);assert.equal(matches[0].options.portionText,'2 thin slices');
});
