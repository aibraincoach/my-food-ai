import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import {createRequire} from 'node:module';
const real=createRequire(import.meta.url);
function moduleFor(named,match){
 const source=fs.readFileSync(new URL('../src/lib/worker/removal-analysis-base.ts',import.meta.url),'utf8');
 const code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const exports={};new Function('require','exports',code)(name=>{
  if(name==='@/lib/pipeline/analyze')return{analyzePost:async()=>named};
  if(name==='@/lib/fdc/match')return{nutritionResolutionBudget:()=>AbortSignal.timeout(1000),resolveFoodMatchDetailed:async()=>match};
  return real(name);
 },exports);return exports;
}
const resolution={source:'unavailable',name:'Rice',code:'no_match',detail:'No matching reference.'};
for(const openFailed of [false,true])test('fresh removal base carries resolution and identification, openFailed='+openFailed,async()=>{
 const named={regions:[],captionOnly:[{name:'Rice',portionGrams:100,portionText:'100 g'}],identification:{model:'muse-spark-1.3',host:'meta',openFailed}};
 const match={food:null,unavailable:{code:'no_match',detail:'No matching reference.'},resolution};
 const admin={from(){return{select(){return this},eq(){return this},abortSignal(){return this},single:async()=>({data:{caption:'Rice'},error:null,status:200})}}};
 const base=await moduleFor(named,match).freshRemovalAnalysisBase(admin,'post','job',['food']);
 if(!openFailed)assert.deepEqual(base.rows[0].nutrition.resolution,resolution);
 assert.deepEqual(base.identification,{model:'muse-spark-1.3',host:'meta',openFailed,isLabel:false});
 assert.deepEqual(moduleFor(named,match).removalBaseItems(base)[0].resolution,resolution);
});
