// #1998 review: the kept-meal path must save its food reading through the guarded function, never by a plain update.
import test from'node:test';import assert from'node:assert/strict';import fs from'node:fs';import ts from'typescript';import{createRequire}from'node:module';
import{HandEditStop}from'../src/lib/worker/hand-edits.ts';
const real=createRequire(import.meta.url);
test('an added photo on a meal kept as it is saves the food reading under the job\'s ownership, and stops if refused',async()=>{
 const base={food_photo_ids:['food'],rows:[]},calls=[],updates=[];
 const admin={from(table){const q={update(value){updates.push([table,Object.keys(value)]);return q;},select(){return q},eq(){return q},order(){return q},limit(){return q},maybeSingle:async()=>({data:{id:'job'},error:null}),single:async()=>({data:{user_id:'owner',removal_analysis_base:{}},error:null}),then(resolve){return Promise.resolve({data:table==='post_media'?[{id:'food'}]:[],error:null}).then(resolve)}};return q;},
  async rpc(name,args){calls.push([name,args]);return{data:null,error:{code:'PT409',message:'Food reading no longer owns meal'},status:409};}};
 const code=ts.transpileModule(fs.readFileSync(new URL('../src/lib/worker/jobs/correct.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,exports={};
 new Function('require','exports',code)(name=>{
  if(name==='@/lib/pipeline/correction-ready')return{waitForInitialAnalysis:async()=>{},loadCorrectionItems:async()=>[{id:'item',name:'Toast'}]};
  if(name==='@/lib/posts/timeline')return{readPostComments:async()=>[],readCorrectionProgress:async()=>[]};
  if(name==='@/lib/worker/removal-analysis-base')return{freshRemovalAnalysisBase:async()=>base,removalBaseItems:()=>[]};
  if(name==='@/lib/worker/replay-food-base')return{replayFoodBase:async()=>{throw new HandEditStop('fixture');}};
  if(name==='@/lib/pipeline/persist')return{markReady:async()=>assert.fail('a refused save must not finish the meal')};
  if(name==='./recompute')return{default:async()=>{}};
  return real(name);
 },exports);
 await assert.rejects(exports.default(admin,{id:'job',post_id:'post',payload:{photo_added:true},error:null}));
 assert.deepEqual(updates.filter(([table])=>table==='posts'),[]);
 assert.deepEqual(calls,[['save_food_analysis_base',{p_post_id:'post',p_job_id:'job',p_base:base}]]);
});
