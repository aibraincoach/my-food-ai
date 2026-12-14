import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import ts from 'typescript';
import * as screening from '../src/lib/moderation/photo-screen-context.ts';
import * as photoLoader from '../src/lib/pipeline/photo-loader.ts';
import * as attachmentScope from '../src/lib/pipeline/attachment-photo-scope.ts';
import {photoInputDigest} from '../src/lib/moderation/screened-photo.ts';

function load(path,modules){
 const url=new URL(path,import.meta.url),requireReal=createRequire(url),exports={};
 const code=ts.transpileModule(readFileSync(url,'utf8'),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},
 }).outputText;
 new Function('require','exports',code)(name=>modules[name]??requireReal(name),exports);
 return exports;
}

for(const dual of [false,true]){
 test(`a later attachment completes with an unreadable failed photo in the meal (dual=${dual})`,async()=>{
  const events=[],older={id:'failed',storage_path:'owner/post/1.jpg',attachment_analysis_failed:true},
   later={id:'new',storage_path:'owner/post/2.jpg',attachment_analysis_failed:false,mirror_revision:'sharp-v3:'+ 'a'.repeat(64)};
  const admin={
   from(table){
    let skipFailed=false;
    const query={
     select(){return query;},
     or(){return query;},
     eq(key,value){
      if((table==='post_media'&&key==='attachment_analysis_failed')||
        (table==='post_photo_screens'&&key==='post_media.attachment_analysis_failed'))skipFailed=value===false;
      return query;
     },
     order(){return query;},
     limit(){return query;},
     maybeSingle:async()=>({data:{user_id:'owner',created_at:'2026-01-01T12:00:00Z'},error:null}),
     then(resolve){
      assert.ok(['post_media','post_photo_screens'].includes(table),table);
      const rows=skipFailed?[later]:[older,later];
      const data=table==='post_media'?rows:rows.map(photo=>({
       media_id:photo.id,generation:'generation-'+photo.id,verdict:'pending',post_media:photo,
      }));
      return Promise.resolve({data,error:null}).then(resolve);
     },
    };
    return query;
   },
   storage:{from:()=>({async download(path){
    events.push(['download',path]);
    if(path===older.storage_path)return {data:null,error:{message:'missing',statusCode:'404'}};
    return {data:new Blob([path]),error:null};
   }})},
   rpc(name,args){
    if(name==='anonymous_model_identity')return {abortSignal:async()=>({data:false,error:null})};
    assert.equal(name,'record_photo_screen');
    events.push(['screened',args.p_expected.map(entry=>entry.media_id)]);
    return Promise.resolve({data:true,error:null});
   },
  };
  const writeStore={mediaDualWriteEnabled:()=>dual,serviceWriteMediaStore:async()=>({})};
  const mirror=load('../src/lib/pipeline/photo-mirror.ts',{
   './attachment-photo-scope':attachmentScope,'./photo-loader':photoLoader,
   '@/lib/media/store/write-server':writeStore,
  });
  const remaining=load('../src/lib/moderation/remaining-photos.ts',{
   './photo-screen-context':screening,
   '@/lib/meta/spark':{async identifyItems(first,_mime,_caption,_regions,_prior,rest){
    await screening.recordScreenedPhotoInputs([first,...rest].map(photoInputDigest),'none');
   }},
  });
  const {runJob}=load('../src/lib/worker/handlers.ts',{
   '@/lib/media/store/write-server':writeStore,'@/lib/pipeline/photo-mirror':mirror,
   '@/lib/moderation/remaining-photos':remaining,
   '@/lib/worker/jobs/correct':{default:async()=>{events.push(['correct','new']);}},
  });

  await runJob(admin,{id:'job',kind:'correct',post_id:'post',payload:{photo_cutoff_at:'2026-12-13T13:00:00Z'}});
  assert.deepEqual(events,[['correct','new'],['download',later.storage_path],['screened',['new']]]);
 });
}
