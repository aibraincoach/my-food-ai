import {PHOTO_VARIANT_WIDTHS} from '../src/lib/media/photo-variant-paths.ts';
import * as cancellation from '../src/lib/cancellation.ts';
import * as photoLimits from '../src/lib/media/photo-limits.ts';
import * as workerErrors from '../src/lib/worker/errors.ts';
import * as uploadWindow from '../src/lib/media/upload-window.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {isOwnedPhotoPath} from '../src/lib/media/paths.ts';
import {feedPhotoPath,MAX_FEED_SOURCE_BYTES} from '../src/lib/posts/feed-photo.ts';
import {withJobPhotos,loadPhoto,coalescePhotoMirrorWork} from '../src/lib/pipeline/photo-loader.ts';
const source=ts.transpileModule(readFileSync(new URL('../src/lib/pipeline/photo-mirror.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const owner='11111111-1111-4111-8111-111111111111',post='22222222-2222-4222-8222-222222222222',path=`${owner}/${post}/0.jpg`,sha='a'.repeat(64);
function fixture({failFeed=false,enabled=true,revision=null,failWidth,readError,failMarker=false,foreign=false,existing=false,missing=false,createdAt=new Date().toISOString()}={}){
 const events=[],photos=[{id:'photo',storage_path:foreign?'foreign/post/0.jpg':path,mirror_revision:revision}];
 const admin={from(table){const query={select(){return query;},eq(){return query;},order(){return query;},limit(){return query;},maybeSingle:async()=>({data:{user_id:owner,created_at:createdAt},error:null}),update(value){events.push(['marker',value.mirror_revision]);query.saved=true;return query;},then(resolve){return Promise.resolve(query.saved?{data:failMarker?[]:[{id:'photo'}],error:null}:{data:photos,error:null}).then(resolve);}};return query;}};
 const exports={};vm.runInNewContext(source,{exports,Uint8Array,Buffer,AbortSignal,Error,require(name){
  if(name==='@/lib/cancellation')return cancellation;
  if(name==='@/lib/media/photo-limits')return photoLimits;
  if(name==='@/lib/media/paths')return{isOwnedPhotoPath};
  if(name==='@/lib/posts/feed-photo')return{feedPhotoPath,MAX_FEED_SOURCE_BYTES};
  if(name==='@/lib/media/store/write-server')return{mediaDualWriteEnabled:()=>enabled,serviceWriteMediaStore:async()=>({get:async()=>readError?{data:null,error:readError}:existing?{data:new Response('RIFFold-WEBPbytes'),error:null}:{data:null,error:{kind:'missing'}},put:async(key)=>{events.push(['copy',key]);return{error:key.includes(String(failWidth))?Error('mirror unavailable'):null};}}),mirrorLoadedOriginal:async(_db,key,bytes)=>{events.push(['original',key,bytes.length]);return sha;},mirrorPrimaryCopy:async(_db,key,options)=>{events.push(['feed',key,options?.maxBytes,options?.signal instanceof AbortSignal]);if(failFeed)throw Error('feed mirror unavailable');}};
  if(name==='./photo-loader')return{coalescePhotoMirrorWork,loadPhoto:async()=>{events.push(['load']);return missing?{data:null,error:{message:'Object not found',statusCode:'404'}}:{data:new Blob(['jpeg']),error:null};}};
  if(name==='@/lib/media/photo-variants')return{photoVariantSourceWidth:async()=>1600,validatePhotoVariant:async()=>{},PHOTO_VARIANT_WIDTHS,buildPhotoVariants:async()=>{if(existing)assert.fail('regenerated immutable existing copies');return PHOTO_VARIANT_WIDTHS.map(targetWidth=>({targetWidth,bytes:new Uint8Array([1])}));},photoVariantPath:(key,width)=>key.replace('.jpg',`.sharp-v2-${width}.webp`)};
  if(name==='@/lib/worker/errors')return workerErrors;
  if(name==='@/lib/media/upload-window')return uploadWindow;
  throw Error(name);
 }});
 return{events,admin,run:()=>exports.ensureMirroredPostPhotos(admin,post)};
}
test('readiness is saved only after original and all five mirror copies verify; same job coalesces calls',async()=>{
 const f=fixture();await withJobPhotos(()=>Promise.all([f.run(),f.run()]));assert.deepEqual(f.events.map(e=>e[0]),['load','original','feed',...PHOTO_VARIANT_WIDTHS.map(()=> 'copy'),'marker']);assert.equal(f.events.at(-1)[1],`sharp-v3:${sha}`);
 await withJobPhotos(f.run);assert.equal(f.events.filter(e=>e[0]==='load').length,2,'another job checks new attachments again');
});
test('mirror failure cannot save readiness, and a later job can retry',async()=>{
 const f=fixture({failWidth:640});await assert.rejects(withJobPhotos(f.run),/mirror unavailable/);assert.ok(!f.events.some(e=>e[0]==='marker'));
});
test('off mode and already mirrored photos perform no object work',async()=>{
 for(const options of [{enabled:false},{revision:`sharp-v3:${sha}`}]){const f=fixture(options);await f.run();assert.deepEqual(f.events,[]);}
});
test('a foreign key or changed media row cannot be certified',async()=>{
 const foreign=fixture({foreign:true});await assert.rejects(foreign.run,/does not belong/);assert.deepEqual(foreign.events,[]);
 const changed=fixture({failMarker:true});await assert.rejects(changed.run,/changed during mirroring/);
});
test('the model consumes the same original Blob that the mirror worker loaded',async()=>{
 let reads=0;const db={storage:{from:()=>({download:async()=>{reads++;return{data:new Blob(['original']),error:null};}})}};
 await withJobPhotos(async()=>{const first=await loadPhoto(db,path),second=await loadPhoto(db,path);assert.equal(first.data,second.data);assert.equal(reads,1);});
});

test('partial retry mirrors authoritative primary copies without codec regeneration',async()=>{const f=fixture({existing:true});await f.run();assert.equal(f.events.filter(e=>e[0]==='copy').length,5);assert.equal(f.events.at(-1)[0],'marker');});

test('a mirror outage fails the job and blocks markReady before any ready RPC, while the analysis has already started',async()=>{
 const {runJob}=await import('../src/lib/worker/handlers.ts'),{markReady}=await import('../src/lib/pipeline/persist.ts');
 const previous=process.env.MEDIA_WRITE_MODE;process.env.MEDIA_WRITE_MODE='dual';
 let ran=false,rpcs=0;const q={select(){return q;},eq(){return q;},order(){return q;},limit(){return q;},then(resolve){return Promise.resolve({data:null,error:{message:'mirror state unavailable'},status:503}).then(resolve);}};
 const admin={from(table){assert.equal(table,'post_media');return q;},rpc(name){if(name==='anonymous_model_identity')return{abortSignal:async()=>({data:false,error:null})};rpcs++;assert.fail('readiness proceeded despite mirror failure');}};
 try{await assert.rejects(runJob(admin,{id:'job',kind:'analyze',post_id:post,payload:{}},{analyze:async()=>{ran=true;}}),error=>error.status===503);assert.equal(ran,true);await assert.rejects(markReady(post,admin,'job'),error=>error.status===503);assert.equal(rpcs,0);}finally{if(previous===undefined)delete process.env.MEDIA_WRITE_MODE;else process.env.MEDIA_WRITE_MODE=previous;}
});

test('missing original uses the existing upload grace and never certifies readiness',async()=>{
 const fresh=fixture({missing:true,createdAt:new Date(Date.now()-1000).toISOString()});await assert.rejects(fresh.run,error=>workerErrors.isRetriable(error));assert.deepEqual(fresh.events.map(e=>e[0]),['load']);
 const old=fixture({missing:true,createdAt:new Date(Date.now()-uploadWindow.UPLOAD_GRACE_MS-1000).toISOString()});await assert.rejects(old.run,error=>!workerErrors.isRetriable(error));assert.deepEqual(old.events.map(e=>e[0]),['load']);
});

test('transient primary derivative failure retains worker retry status and never certifies readiness',async()=>{const f=fixture({readError:{kind:'unavailable',statusCode:'503'}});await assert.rejects(f.run,error=>workerErrors.isRetriable(error)&&error.status===503);assert.ok(!f.events.some(e=>e[0]==='marker'));});

test('permanent primary derivative denial remains non-retriable without readiness',async()=>{const f=fixture({readError:{kind:'forbidden',statusCode:'403'}});await assert.rejects(f.run,error=>!workerErrors.isRetriable(error)&&error.status===403);assert.ok(!f.events.some(e=>e[0]==='marker'));});

test('old three-width readiness cannot skip the five-width checkpoint',async()=>{const f=fixture({revision:`sharp-v2:${sha}`});await f.run();assert.equal(f.events.filter(e=>e[0]==='copy').length,5);assert.equal(f.events.at(-1)[1],`sharp-v3:${sha}`);});

test('the browser-uploaded .feed.jpg is mirrored before readiness, and its failure blocks readiness (#1486)',async()=>{
 const f=fixture();await withJobPhotos(f.run);
 assert.deepEqual(f.events.find(e=>e[0]==='feed'),['feed',`${owner}/${post}/0.feed.jpg`,4*1024*1024,true],'the feed copy read is bounded by the feed cap and a transfer deadline');
 const failed=fixture({failFeed:true});await assert.rejects(withJobPhotos(failed.run),/feed mirror unavailable/);
 assert.ok(!failed.events.some(e=>e[0]==='marker'),'readiness saved without the feed copy in R2');
});
