import test from 'node:test';import assert from 'node:assert/strict';
import {photosInAttachmentScope} from '../src/lib/pipeline/attachment-photo-scope.ts';
import vm from 'node:vm';import ts from 'typescript';import {readFileSync} from 'node:fs';
// Execute the actual analyze handler. Segmentation/identification and persistence
// are fixtures here; this proves dispatch and ownership, not a live model result.
function handler({photos=true}={}){
 const named={postId:'new',userId:'owner',photoWidth:10,photoHeight:10,regions:photos?[{maskPath:'owner/new/masks/job/0.png',item:{name:'Spaghetti',portionGrams:200}}]:[],captionOnly:photos?[]:[{name:'Spaghetti',portionGrams:200}],summary:'Spaghetti'};
 const calls={analysis:[],persist:[]};let exported={};
 const code=ts.transpileModule(readFileSync('src/lib/worker/jobs/analyze.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const prior={hint:'Historical identity hints only: Spaghetti',named:{postId:'old',regions:[],captionOnly:[{portionGrams:100}]},nutrition:[{calories:157}]};
 const modules={
  '@/lib/pipeline/attachment-photo-scope':{photosInAttachmentScope},
  '@/lib/intake/cocktail-recipes':{cocktailFromCaption:()=>null},'@/lib/pipeline/cocktail':{},'@/lib/push/send':{},
  '@/lib/pipeline/prior':{findPrior:async()=>prior},
  '@/lib/pipeline/analyze':{analyzePost:async(...args)=>{calls.analysis.push(args);return named;}},
  '@/lib/worker/errors':{ioError:()=>Error('fixture')},
  '@/lib/pipeline/persist':{persistAnalysis:async(...args)=>calls.persist.push(args),refreshOperatorSavedMeal:async()=>{}}
 };
 vm.runInNewContext(code,{exports:exported,require:name=>{assert.ok(name in modules,name);return modules[name];}});
 const query=data=>({select(){return this;},eq(){return this;},maybeSingle:async()=>({data,error:null}),then:resolve=>resolve({data,error:null})});
 const db={from:table=>query(table==='posts'?{analysis_initialized_at:null,caption:'A full plate of spaghetti',user_id:'owner'}:photos?[{id:'photo',not_eaten:false}]:[]),rpc:async()=>({error:null})};
 return{run:()=>exported.default(db,{id:'job',post_id:'new',payload:{}}),calls,named};
}
for(const photos of [true,false])test(`${photos?'photo':'text'} meal always analyzes its own caption; historical corrected portions cannot bypass it`,async()=>{
 const h=handler({photos});await h.run();assert.equal(h.calls.analysis.length,1);assert.equal(h.calls.analysis[0][1],'new');assert.match(h.calls.analysis[0][2],/identity hints/);assert.equal(h.calls.persist[0][1],h.named);assert.equal(h.calls.persist[0][2],undefined,'no prior nutrition passes into persistence');
 if(photos){assert.equal(h.named.regions[0].item.portionGrams,200);assert.match(h.named.regions[0].maskPath,/new\/masks/);}
});
