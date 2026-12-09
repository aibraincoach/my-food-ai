import test from'node:test';import assert from'node:assert/strict';import fs from'node:fs';import ts from'typescript';import{createRequire}from'node:module';
import{recordCall}from'../src/lib/trace/record.ts';import{withJobTraces}from'../src/lib/trace/batch.ts';
const real=createRequire(import.meta.url);
test('added-photo correction flushes its fresh identification trace before the atomic food-photo save',async()=>{
 const events=[],job={id:'job',post_id:'post',payload:{photo_added:true},error:null},base={food_photo_ids:['food'],rows:[],identification:{model:'fixture',host:'meta',openFailed:false,isLabel:false}};
 const items=[{id:'item',name:'Toast'}],nutrition={name:'Toast',calories:100,protein_g:2,carbs_g:10,fat_g:5,micronutrients:[],source_ref:'77'};
 const admin={from(table){if(table==='model_calls')return{insert(rows){events.push('trace');assert.equal(rows.length,1);assert.equal(rows[0].post_id,'post');return{abortSignal:async()=>({error:null})};}};const q={update(){return q},select(){return q},eq(){return q},order(){return q},limit(){return q},maybeSingle:async()=>({data:{id:'job'},error:null}),single:async()=>({data:{user_id:'owner',removal_analysis_base:{}},error:null}),then(resolve){return Promise.resolve({data:table==='post_media'?[{id:'food'}]:[],error:null}).then(resolve)}};return q;},async rpc(name,args){assert.equal(name,'persist_food_photo_correction');assert.equal(args.p_base,base);events.push('persist');return{data:true,error:null};}};
 const source=fs.readFileSync(new URL('../src/lib/worker/jobs/correct.ts',import.meta.url),'utf8');const code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;const exports={};
 new Function('require','exports',code)(name=>{
  if(name==='@/lib/pipeline/correction-ready')return{waitForInitialAnalysis:async()=>{},loadCorrectionItems:async()=>items};
  if(name==='@/lib/posts/timeline')return{readPostComments:async()=>[],readCorrectionProgress:async()=>[]};
  if(name==='@/lib/worker/removal-analysis-base')return{freshRemovalAnalysisBase:async()=>recordCall('spark_identify',{},async()=>base),removalBaseItems:()=>items};
  if(name==='@/lib/worker/replay-food-base')return{replayFoodBase:async()=>({items:[nutrition],rows:[{name:'Toast',nutrition}]})};
  if(name==='@/lib/pipeline/wording')return{safeSummary:async()=>'Updated.'};
  if(name==='@/lib/pipeline/persist')return{markReady:async()=>true};
  if(name==='./recompute')return{default:async()=>{}};
  return real(name);
 },exports);
 await withJobTraces(admin,job,()=>exports.default(admin,job));assert.deepEqual(events,['trace','persist']);
});
