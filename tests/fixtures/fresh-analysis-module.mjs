import fs from 'node:fs';import ts from 'typescript';import{createRequire}from'node:module';
const real=createRequire(import.meta.url);
export function freshAnalysisHarness(file,match,named={postId:'post',regions:[],captionOnly:[{name:'Rice',portionGrams:100,portionText:'100 g'}],summary:'Rice',identification:{model:'fixture',host:'meta',openFailed:false}}){
 const writes=[],matches=[],traces=[];
 function load(file){const exports={},code=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;new Function('require','exports',code)(dependency,exports);return exports;}
 function dependency(name){
  if(name==='@/lib/pipeline/analyze')return{analyzePost:async()=>named};
  if(name==='@/lib/fdc/match')return{traceNutritionReuse:async()=>{},nutritionResolutionBudget:()=>AbortSignal.timeout(1000),resolveFoodMatchDetailed:async(_db,name,_caption,_signal,options)=>{matches.push({name,options});return match;}};
  if(name==='@/lib/fdc/meal-match')return load('src/lib/fdc/meal-match.ts');if(name==='./match')return dependency('@/lib/fdc/match');if(name==='./nutrients')return real('../../src/lib/fdc/nutrients.ts');
  if(name==='@/lib/nutrition/fresh-match')return load('src/lib/nutrition/fresh-match.ts');
  if(name==='@/lib/trace/record')return{recordCall:async(_kind,request,fn)=>{const value=await fn();traces.push({request,value});return value;}};
  if(name==='./pending-items')return{pendingNames:real('../../src/lib/pipeline/pending-items.ts').pendingNames,writePendingNames:async()=>{},writePendingKcal:async()=>{}};
  if(name==='@/lib/intake/sync-item-drinks')return{syncItemDrinks:async()=>{}};
  if(name==='./wording')return{safeSummary:async()=>'Rice'};
  if(name==='./cocktail')return real('../../src/lib/pipeline/cocktail.ts');
  if(name==='./wine')return real('../../src/lib/pipeline/wine.ts');
  return real(name);
 }
 const admin={from(){return{select(){return this;},eq(){return this;},abortSignal(){return this;},single:async()=>({data:{caption:named.caption??'Rice'},error:null,status:200})};},async rpc(name,args){writes.push({name,args});return{data:false,error:null};}};
 return{named,exports:load(file),admin,writes,matches,traces};
}
