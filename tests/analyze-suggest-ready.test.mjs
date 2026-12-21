import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import ts from 'typescript';
import {readFileSync} from 'node:fs';
import {suggestAfterReadyIfPhoto} from '../src/lib/meal-groups/suggest.ts';

function loadAnalyze(modules){
 const exported={};
 const code=ts.transpileModule(readFileSync('src/lib/worker/jobs/analyze.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 vm.runInNewContext(code,{exports:exported,require:name=>{assert.ok(name in modules,name);return modules[name];}});
 return exported.default;
}

const named={postId:'new',userId:'owner',photoWidth:10,photoHeight:10,regions:[{maskPath:'owner/new/masks/job/0.png',item:{name:'Spaghetti',portionGrams:200}}],captionOnly:[],summary:'Spaghetti',needsInput:null};

test('suggestAfterReadyIfPhoto skips until the post is ready and calls suggest for a ready photo meal',async()=>{
 const rpcCalls=[];
 const db={from(table){
  if(table==='post_media')return{select(){return this;},eq(){return this;},then:resolve=>resolve({data:[{not_eaten:false}],error:null})};
  return{select(){return this;},eq(){return this;},maybeSingle:async()=>({data:{status:'processing',render_time_zone:'Asia/Tokyo'},error:null})};
 },rpc:(name,args)=>{rpcCalls.push({name,args});return{data:{ok:true,action:'none'},error:null};}};
 await suggestAfterReadyIfPhoto(db,'00000000-0000-4000-8000-000000000099');
 assert.equal(rpcCalls.length,0);
 const owner='00000000-0000-4000-8000-000000000001';
 db.from=table=>{
  if(table==='post_media')return{select(){return this;},eq(){return this;},then:resolve=>resolve({data:[{not_eaten:false}],error:null})};
  if(table==='profiles')return{select(){return this;},eq(){return this;},maybeSingle:async()=>({data:{group_suggestions_enabled:true},error:null})};
  return{select(){return this;},eq(){return this;},maybeSingle:async()=>({data:{status:'ready',render_time_zone:'Asia/Tokyo',user_id:owner},error:null})};
 };
 await suggestAfterReadyIfPhoto(db,'00000000-0000-4000-8000-000000000099');
 assert.deepEqual(rpcCalls,[{name:'suggest_meal_group',args:{p_post_id:'00000000-0000-4000-8000-000000000099',p_time_zone:'Asia/Tokyo'}}]);
 const disabledCalls=rpcCalls.length;
 db.from=table=>{
  if(table==='post_media')return{select(){return this;},eq(){return this;},then:resolve=>resolve({data:[{not_eaten:false}],error:null})};
  if(table==='profiles')return{select(){return this;},eq(){return this;},maybeSingle:async()=>({data:{group_suggestions_enabled:false},error:null})};
  return{select(){return this;},eq(){return this;},maybeSingle:async()=>({data:{status:'ready',render_time_zone:'UTC',user_id:owner},error:null})};
 };
 await suggestAfterReadyIfPhoto(db,'00000000-0000-4000-8000-000000000099');
 assert.equal(rpcCalls.length,disabledCalls,'suggest RPC should skip when grouping is disabled');
});

test('analyze retry branch reaches markReady so grouping runs from the ready hook',async()=>{
 const markCalls=[];
 const modules={
  '@/lib/intake/cocktail-recipes':{cocktailFromCaption:()=>null},
  '@/lib/pipeline/cocktail':{},
  '@/lib/push/send':{},
  '@/lib/pipeline/prior':{findPrior:async()=>null},
  '@/lib/pipeline/analyze':{analyzePost:async()=>named},
  '@/lib/worker/errors':{ioError:(_m,e)=>Error(e?.message??'fixture')},
  '@/lib/meal-groups/suggest':{suggestAfterPhoto:async()=>{throw Error('should use markReady hook');}},
  '@/lib/pipeline/persist':{
   markReady:async(...args)=>{markCalls.push(args);return true;},
   persistAnalysis:async()=>{throw Error('retry must not persist again');},
   refreshOperatorSavedMeal:async()=>{},
  },
 };
 const analyze=loadAnalyze(modules);
 const db={from:()=>({select(){return this;},eq(){return this;},maybeSingle:async()=>({data:{analysis_initialized_at:'2026-01-01',question:null,caption:'x',user_id:'u',render_time_zone:'UTC'},error:null}),then:resolve=>resolve({data:[{id:'p',not_eaten:false}],error:null})}),rpc:async()=>({error:null})};
 await analyze(db,{id:'job',post_id:'new',payload:{}});
 assert.equal(markCalls.length,1);
 assert.equal(markCalls[0][0],'new');
});