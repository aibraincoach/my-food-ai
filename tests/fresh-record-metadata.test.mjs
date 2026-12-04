import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import ts from 'typescript';import{createRequire}from'node:module';
const real=createRequire(import.meta.url);
const food={fdcId:7,description:'Rice, white, cooked',dataType:'SR Legacy',foodNutrients:[{nutrientId:1008,nutrientName:'Energy',value:130,unitName:'KCAL'}]};
const facts={source:'selected',name:'Rice',matcherVersion:'fdc-reference-v9',reference:'7'};
function harness(file,match){
 const named={postId:'post',regions:[],captionOnly:[{name:'Rice',portionGrams:100,portionText:'100 g'}],summary:'Rice',identification:{model:'fixture',host:'meta',openFailed:false}};
 const writes=[],exports={};const code=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 new Function('require','exports',code)(name=>{
  if(name==='@/lib/pipeline/analyze')return{analyzePost:async()=>named};
  if(name==='@/lib/fdc/match')return{nutritionResolutionBudget:()=>AbortSignal.timeout(1000),resolveFoodMatchDetailed:async()=>match};
  if(name==='./pending-items')return{writePendingNames:async()=>{},writePendingKcal:async()=>{}};
  if(name==='@/lib/intake/drinks-from-items')return{syncItemDrinks:async()=>{}};
  if(name==='./wording')return{safeSummary:async()=>'Rice'};
  if(name==='./results-card')return{renderResultsCard:async()=>false};
  return real(name);
 },exports);
 const admin={from(){return{select(){return this;},eq(){return this;},abortSignal(){return this;},single:async()=>({data:{caption:'Rice'},error:null,status:200})};},async rpc(name,args){writes.push({name,args});return{data:false,error:null};}};
 return{named,exports,admin,writes};
}
for(const unavailable of[false,true])for(const path of['fresh','removal'])test(path+' record metadata pair, non-FDC='+unavailable,async()=>{
 const match=unavailable?{food:{...food,approximation:{kind:'estimate',basis:'Rice'}},unavailable:null,resolution:null}:{food,unavailable:null,resolution:facts};
 const h=harness(path==='fresh'?'src/lib/pipeline/persist.ts':'src/lib/worker/removal-analysis-base.ts',match);
 let row;if(path==='fresh'){await h.exports.persistAnalysis(h.admin,h.named,undefined,'job');row=h.writes.find(w=>w.name==='persist_analysis_with_facts').args.p_items[0].nutrition;}
 else row=(await h.exports.freshRemovalAnalysisBase(h.admin,'post','job',['food'])).rows[0].nutrition;
 assert.equal(row.record_description,unavailable?null:food.description);assert.equal(row.record_data_type,unavailable?null:food.dataType);assert.deepEqual(row.resolution,match.resolution);
 assert.equal(row.record_description===null,row.record_data_type===null);if(row.record_description!==null)assert.match(row.source_ref,/^[0-9]+$/);
});
