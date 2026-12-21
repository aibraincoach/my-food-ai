import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import ts from 'typescript';
import {readFileSync} from 'node:fs';

function loadAnalyze(modules){
 const exported={};
 const code=ts.transpileModule(readFileSync('src/lib/worker/jobs/analyze.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 vm.runInNewContext(code,{exports:exported,require:name=>{assert.ok(name in modules,name);return modules[name];}});
 return exported.default;
}

const named={postId:'new',userId:'owner',photoWidth:10,photoHeight:10,regions:[{maskPath:'owner/new/masks/job/0.png',item:{name:'Spaghetti',portionGrams:200}}],captionOnly:[],summary:'Spaghetti',needsInput:null};

test('analyze calls meal-group suggest only after the post is ready',async()=>{
 const suggests=[];
 const modules={
  '@/lib/intake/cocktail-recipes':{cocktailFromCaption:()=>null},
  '@/lib/pipeline/cocktail':{},
  '@/lib/push/send':{},
  '@/lib/pipeline/prior':{findPrior:async()=>null},
  '@/lib/pipeline/analyze':{analyzePost:async()=>named},
  '@/lib/worker/errors':{ioError:(_m,e)=>Error(e?.message??'fixture')},
  '@/lib/meal-groups/suggest':{suggestAfterPhoto:async(...args)=>{suggests.push(args);return{ok:true,action:'none'};}},
  '@/lib/pipeline/persist':{persistAnalysis:async()=>{},refreshOperatorSavedMeal:async()=>{}},
 };
 const analyze=loadAnalyze(modules);
 const initial={analysis_initialized_at:null,caption:'plate',user_id:'owner',render_time_zone:'UTC'};
 let postSelect=0;
 const query=data=>({select(){return this;},eq(){return this;},maybeSingle:async()=>({data,error:null}),then:resolve=>resolve({data,error:null})});
 const db={from:table=>{
  if(table!=='posts')return query([{id:'photo',not_eaten:false}]);
  postSelect++;
  if(postSelect===1)return query(initial);
  if(postSelect===2)return query({status:'processing'});
  if(postSelect===3)return query(initial);
  return query({status:'ready'});
 },rpc:async()=>({error:null})};
 await analyze(db,{id:'job',post_id:'new',payload:{}});
 assert.equal(suggests.length,0,'held meals must not call suggest while status is not ready');
 await analyze(db,{id:'job2',post_id:'new',payload:{}});
 assert.equal(suggests.length,1);
 assert.equal(suggests[0][1],'new');
 assert.equal(suggests[0][2],'UTC');
});