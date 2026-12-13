import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import ts from 'typescript';
import {ApiError} from '../src/lib/worker/errors.ts';

const requireReal=createRequire(import.meta.url);
const source=readFileSync(new URL('../src/lib/worker/jobs/correct.ts',import.meta.url),'utf8');
const code=ts.transpileModule(source,{
 compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},
}).outputText;

function recovery(originalCount,{alreadyAnalyzed=false,replyToPhotoQuestion=false,askAgain=false,completedReply}={}){
 const calls=[];
 let prepared;
 const added={id:'new',storage_path:'owner/post/99.jpg'};
 const food=[
  ...Array.from({length:originalCount},(_,index)=>({id:String(index),storage_path:`owner/post/${index}.jpg`})),
  {id:'failed',storage_path:'owner/post/98.jpg',failed:true},
  ...(replyToPhotoQuestion?[{id:'asked-first',storage_path:'owner/post/97.jpg'}]:[]),
  added,
 ];
 const row={analysis_initialized_at:alreadyAnalyzed?'2026-12-13T12:00:00Z':null,user_id:'owner',author_locale:'en'};
 const job={id:'job',post_id:'post',payload:replyToPhotoQuestion?{}:{
  attachment_photo_id:added.id,added_media_id:added.id,photo_added:true,
  ...(alreadyAnalyzed?{photo_in_initial_recovery:true}:{})}};
 const db={
  from(table){
   const filters={};let exclude,limit,head,requiredIds;
   const selected=()=>food.filter(photo=>
    (filters.attachment_analysis_failed!==false||!photo.failed)&&
    (filters.id===undefined||filters.id===photo.id)&&photo.id!==exclude&&
    (!requiredIds||requiredIds.includes(photo.id)));
   const query={
    select(_columns,options){head=options?.head;return query;},
    eq(key,value){filters[key]=value;return query;},
    neq(_key,value){exclude=value;return query;},
    in(_key,value){requiredIds=value;return query;},
    limit(value){limit=value;return query;},
    order(){return query;},
    abortSignal(){return query;},
    update({payload}){prepared=payload;calls.push(['snapshot',payload.photo_in_initial_recovery]);return query;},
    single:async()=>({data:row,error:null}),
    maybeSingle:async()=>({data:table==='post_media'?selected()[0]:{...row,id:'job'},error:null}),
    then(resolve){
     assert.equal(table,'post_media');
     const data=selected();
     return Promise.resolve({count:head?data.length:null,data:head?null:data.slice(0,limit),error:null}).then(resolve);
    },
   };
   return query;
  },
  async rpc(name){calls.push([name]);return {data:true,error:null};},
 };
 const modules={
  './recompute':{default:()=>assert.fail('Recovery already has an initialized item set')},
  '@/lib/pipeline/correction-ready':{
   async waitForInitialAnalysis(){if(!row.analysis_initialized_at)throw new ApiError(409,'','Failed initial analysis');},
   async loadCorrectionItems(){assert.ok(row.analysis_initialized_at);return [];},
  },
  './analyze':{
   async analyzeMeal(_admin,_job,requiredPhotoId){
    calls.push(['initial',requiredPhotoId]);
    row.analysis_initialized_at='2026-12-13T12:00:00Z';
   },
  },
  '@/lib/posts/timeline':{readCorrectionProgress:async()=>replyToPhotoQuestion?[
   {id:'first-addition',created_at:'2026-12-13T12:01:00Z',payload:{
    correction_sequence:1,correction_pending_ids:[],needs_input_question:true,
    attachment_photo_id:'asked-first',question_photo_ids:['asked-first'],
   }},
   {id:'second-addition',created_at:'2026-12-13T12:01:01Z',payload:{
    correction_sequence:2,correction_pending_ids:[],needs_input_question:true,
    attachment_photo_id:added.id,question_photo_ids:['asked-first',added.id],
   }},
   ...(completedReply?[{id:'first-answer',created_at:'2026-12-13T12:02:00Z',payload:completedReply}]:[]),
  ]:[]},
  '@/lib/posts/worker-comments':{readWorkerComments:async()=>replyToPhotoQuestion?[{
   id:'answer',created_at:'2026-12-13T12:02:00Z',author:'user',body:'The new photo is soup.',
  }]:[]},
  '@/lib/pipeline/persist':{markReady:async()=>{calls.push(['ready']);return true;}},
  '@/lib/push/send':{sendPostPush:async()=>{calls.push(['question-push']);}},
  '@/lib/pipeline/photo-loader':{loadPhoto:async(_admin,path)=>({data:new Blob([path]),error:null}),releaseLoadedPhotos:async()=>{}},
  '@/lib/meta/client':{
   async createResponse(request){
    const images=request.input[0].content.filter(part=>part.type==='input_image')
     .map(part=>Buffer.from(part.image_url.split(',')[1],'base64').toString());
    calls.push(['correction',images]);
    const question=askAgain?{question:'How much soup?',short:'Clarification needed',options:[]}:null;
    return {status:'completed',outputText:JSON.stringify({items:[],reply:'Done',needs_input:question})};
   },
  },
  '@/lib/trace/batch':{flushJobTraces:async()=>{}},
 };
 const exports={};
 new Function('require','exports',code)(name=>modules[name]??requireReal(name),exports);
 return {calls,run:()=>exports.default(db,job),prepared:()=>prepared};
}

test('recovery includes the new food in initial analysis when all eligible photos fit',async()=>{
 const {run,calls}=recovery(7);
 await run();
 assert.deepEqual(calls,[['snapshot',true],['initial','new'],['complete_empty_correction'],['ready']]);
});

test('a recovered meal can finish on retry without a second analysis or addition',async()=>{
 const {run,calls}=recovery(7,{alreadyAnalyzed:true});
 await run();
 assert.deepEqual(calls,[['complete_empty_correction'],['ready']]);
});

test('recovery of eight original photos applies the ninth as a separate addition',async()=>{
 const {run,calls}=recovery(8);
 await run();
 assert.deepEqual(calls.map(([action])=>action),['initial','snapshot','correction','persist_photo_correction','ready']);
 assert.equal(calls[0][1],undefined,'initial analysis keeps all eight original inputs');
 assert.deepEqual(calls[2][1],[...Array.from({length:7},(_,index)=>`owner/post/${index}.jpg`),'owner/post/99.jpg']);
});

test('an owner reply views both questioned attachments after eight originals',async()=>{
 const {run,calls}=recovery(8,{alreadyAnalyzed:true,replyToPhotoQuestion:true});
 await run();
 assert.deepEqual(calls.map(([action])=>action),['snapshot','correction','persist_correction','ready']);
 assert.deepEqual(calls[1][1],['owner/post/97.jpg','owner/post/99.jpg']);
});

test('a follow-up question retains both attachments for the next owner reply',async()=>{
 const first=recovery(8,{alreadyAnalyzed:true,replyToPhotoQuestion:true,askAgain:true});
 await first.run();
 assert.deepEqual(first.calls.map(([action])=>action),['snapshot','correction','persist_correction_question','question-push']);
 assert.deepEqual(first.prepared().question_photo_ids,['asked-first','new']);
 const second=recovery(8,{
  alreadyAnalyzed:true,replyToPhotoQuestion:true,
  completedReply:{...first.prepared(),correction_sequence:3,correction_pending_ids:[],needs_input_question:true},
 });
 await second.run();
 assert.deepEqual(second.calls[1][1],['owner/post/97.jpg','owner/post/99.jpg']);
});
