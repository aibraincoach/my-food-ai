// #1998 review: the kept-meal path saves its food reading in one step with the foods, never before them.
import test from'node:test';import assert from'node:assert/strict';import fs from'node:fs';import ts from'typescript';import{createRequire}from'node:module';
import{HandEditStop}from'../src/lib/worker/hand-edits.ts';
const real=createRequire(import.meta.url);
for(const answers of [true,false])test(`an added photo on a meal kept as it is: ${answers?'the food reading is saved with the foods in one step, and stops if refused':'a correction that fails saves nothing'}`,async()=>{
 const fetcher=globalThis.fetch,key=process.env.MODEL_API_KEY;process.env.MODEL_API_KEY='fixture';
 globalThis.fetch=async(_input,init)=>{let body={};try{body=JSON.parse(init?.body??'{}');}catch{}if(body.text?.format?.name!=='correct')return new Response(null,{status:201});if(!answers)return new Response(null,{status:400});
  return Response.json({id:'m',status:'completed',output:[{type:'message',role:'assistant',content:[{type:'output_text',text:JSON.stringify({items:[{name:'Toast',portion_text:'100 g',portion_grams:100,region_index:0,keep:'item'}],reply:'Done.',needs_input:null})}]}]});};
 try{
 const base={food_photo_ids:['food'],rows:[]},calls=[],updates=[];
 const admin={from(table){const q={update(value){updates.push([table,Object.keys(value)]);return q;},select(){return q},eq(){return q},abortSignal(){return q},in(){return q},not(){return q},is(){return q},order(){return q},limit(){return q},maybeSingle:async()=>({data:{id:'job',user_id:'owner'},error:null}),single:async()=>({data:{user_id:'owner',removal_analysis_base:{}},error:null}),then(resolve){return Promise.resolve({data:table==='post_media'?[{id:'food',storage_path:'owner/post/1.jpg'}]:[],error:null}).then(resolve)}};return q;},
  async rpc(name,args){calls.push([name,args]);return{data:null,error:{code:'PT409',message:'Food reading no longer owns meal'},status:409};}};
 const code=ts.transpileModule(fs.readFileSync(new URL('../src/lib/worker/jobs/correct.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,exports={};
 new Function('require','exports',code)(name=>{
  if(name==='@/lib/pipeline/correction-ready')return{waitForInitialAnalysis:async()=>{},loadCorrectionItems:async()=>[{id:'item',name:'Toast',portion_text:'100 g',portion_grams:100,calories:100,protein_g:1,carbs_g:1,fat_g:1,fibre_g:0,sugar_g:0,sodium_mg:0,micronutrients:[],source_ref:'1',box:null,mask_path:null}]};
  if(name==='@/lib/posts/timeline')return{readPostComments:async()=>[],readCorrectionProgress:async()=>[]};
  if(name==='@/lib/worker/removal-analysis-base')return{freshRemovalAnalysisBase:async()=>base,removalBaseItems:()=>[]};
  if(name==='@/lib/worker/replay-food-base')return{replayFoodBase:async()=>{throw new HandEditStop('fixture');}};
  if(name==='@/lib/pipeline/persist')return{photoCopies:async()=>{},markReady:async()=>assert.fail('a refused save must not finish the meal')};
  if(name==='@/lib/pipeline/photo-loader')return{...real('../src/lib/pipeline/photo-loader.ts'),loadPhoto:async()=>({data:new Blob([new Uint8Array([1])]),error:null})};
  if(name==='./recompute')return{default:async()=>{}};
  return real(name);
 },exports);
 await assert.rejects(exports.default(admin,{id:'job',post_id:'post',payload:{photo_added:true},error:null}),answers?{message:/Correction transaction failed/}:undefined);
 assert.deepEqual(updates.filter(([table])=>table==='posts'),[]);
 assert.deepEqual(calls.map(([name])=>name),answers?['persist_photo_correction_with_base']:[]);if(answers){assert.deepEqual(calls[0][1].p_base,base);assert.deepEqual(calls[0][1].p_expected,['item']);}
 }finally{globalThis.fetch=fetcher;if(key===undefined)delete process.env.MODEL_API_KEY;else process.env.MODEL_API_KEY=key;}
});
