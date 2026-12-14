import test from'node:test';import assert from'node:assert/strict';import fs from'node:fs';import ts from'typescript';import{createRequire}from'node:module';
import{recordCall}from'../src/lib/trace/record.ts';import{withJobTraces}from'../src/lib/trace/batch.ts';
const real=createRequire(import.meta.url);
test('an added photo on an existing base saves its question without publishing a replacement base',async()=>{
 const events=[],question={short:'Clarification needed',question:'What is in the second photo?',options:[]};
 const base={food_photo_ids:['food'],rows:[]};
 const job={id:'job',post_id:'post',payload:{photo_added:true,added_media_id:'added',attachment_photo_id:'added'}};
 const items=[{id:'item',name:'Toast'}];
 const compile=(path,deps)=>{
  const source=fs.readFileSync(new URL(path,import.meta.url),'utf8');
  const code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  const exports={};
  new Function('require','exports',code)(name=>deps[name]??real(name),exports);
  return exports;
 };
 const baseAnalysis=compile('../src/lib/worker/removal-analysis-base.ts',{
  './jobs/correct':{replayCorrection:async()=>({result:{needs_input:question}})},
  '@/lib/pipeline/photo-loader':{releaseLoadedPhotos:async()=>{}},
 });
 const {default:correct}=compile('../src/lib/worker/jobs/correct.ts',{
  '@/lib/pipeline/correction-ready':{waitForInitialAnalysis:async()=>{},loadCorrectionItems:async()=>items},
  '@/lib/posts/timeline':{readCorrectionProgress:async()=>[]},
  '@/lib/posts/worker-comments':{readWorkerComments:async()=>[]},
  '@/lib/worker/removal-analysis-base':baseAnalysis,
  '@/lib/trace/batch':{flushJobTraces:async()=>events.push('trace')},
  '@/lib/push/send':{sendPostPush:async(_admin,_post,text)=>events.push(['push',text])},
  './recompute':{default:async()=>{}},
 });
 const admin={
  from(table){const q={
   update(){return q},select(){return q},eq(){return q},order(){return q},
   maybeSingle:async()=>({data:{id:'job'},error:null}),
   single:async()=>({data:{user_id:'owner',removal_analysis_base:base},error:null}),
   then(resolve){
    assert.equal(table,'post_media');
    return Promise.resolve({data:[{id:'food'},{id:'added'}],error:null}).then(resolve);
   },
  };return q;},
  async rpc(name,args){events.push([name,args]);return {data:true,error:null};},
 };
 await correct(admin,job);
 assert.deepEqual(events,['trace',['persist_food_photo_question',{
  p_post_id:'post',p_job_id:'job',p_expected:['item'],p_question:question,p_question_photo_ids:['added'],p_progress:base,
 }],['push',question.question]]);
 assert.deepEqual(base.food_photo_ids,['food']);
});

test('added-photo correction flushes its fresh identification trace before the atomic food-photo save',async()=>{
 const events=[],job={id:'job',post_id:'post',payload:{photo_added:true,added_media_id:'added'},error:null},base={food_photo_ids:['food'],rows:[],identification:{model:'fixture',host:'meta',openFailed:false,isLabel:false}};
 const updatedBase={...base,food_photo_ids:['added','food']};
 const items=[{id:'item',name:'Toast'}],nutrition={name:'Toast',calories:100,protein_g:2,carbs_g:10,fat_g:5,micronutrients:[],source_ref:'77'};
 const admin={from(table){if(table==='model_calls')return{insert(rows){events.push('trace');assert.equal(rows.length,1);assert.equal(rows[0].post_id,'post');return{abortSignal:async()=>({error:null})};}};const filters={};const q={update(){return q},select(){return q},eq(key,value){filters[key]=value;return q},order(){return q},limit(){return q},maybeSingle:async()=>({data:{id:'job'},error:null}),single:async()=>({data:{user_id:'owner',removal_analysis_base:base},error:null}),then(resolve){return Promise.resolve({data:table==='post_media'&&!filters.not_eaten?[{id:'added'},{id:'food'},...(filters.attachment_analysis_failed===false?[]:[{id:'failed'}])]:[],error:null}).then(resolve)}};return q;},async rpc(name,args){assert.equal(name,'persist_food_photo_correction');assert.equal(args.p_base,updatedBase);events.push('persist');return{data:true,error:null};}};
 const source=fs.readFileSync(new URL('../src/lib/worker/jobs/correct.ts',import.meta.url),'utf8');const code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;const exports={};
 new Function('require','exports',code)(name=>{
  if(name==='@/lib/pipeline/correction-ready')return{waitForInitialAnalysis:async()=>{},loadCorrectionItems:async()=>items};
  if(name==='@/lib/posts/timeline')return{readCorrectionProgress:async()=>[]};
  if(name==='@/lib/posts/worker-comments')return{readWorkerComments:async()=>[]};
  if(name==='@/lib/worker/removal-analysis-base')return{readRemovalAnalysisBase:stored=>stored,appendRemovalBasePhotos:async(_admin,_post,previous,foodIds,addedIds)=>{
   assert.equal(previous,base);assert.deepEqual(foodIds,['added','food']);assert.deepEqual(addedIds,['added']);
   return recordCall('spark_identify',{},async()=>({base:updatedBase,question:null}));
  },removalBaseItems:()=>items};
  if(name==='@/lib/worker/replay-food-base')return{replayFoodBase:async()=>({items:[nutrition],rows:[{name:'Toast',nutrition}]})};
  if(name==='@/lib/pipeline/persist')return{markReady:async()=>true};
  if(name==='./recompute')return{default:async()=>{}};
  return real(name);
 },exports);
 await withJobTraces(admin,job,()=>exports.default(admin,job));assert.deepEqual(events,['trace','persist']);
});
