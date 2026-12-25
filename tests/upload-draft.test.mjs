import test from 'node:test';
import assert from 'node:assert/strict';
import {CaptureFailureError,isPostBlockingUploadFailure} from '../src/lib/posts/capture-failure.ts';
import {PostUploadDraft} from '../src/lib/posts/create.ts';
import {publishUpload,mirrorDraftPhotos,validUploadShots} from '../src/lib/posts/upload-draft.ts';
const id='11111111-1111-4111-8111-111111111111';
const file=new File(['photo'],'photo.jpg',{type:'image/jpeg'});
const image={width:10,height:10,phash:'1',original:new Blob(['original']),feed:new Blob(['feed'])};
const upload={position:0,originalPath:'owner/stage/0.jpg',feedPath:'owner/stage/0.feed.jpg',originalSignedUrl:'https://storage.invalid/original',feedSignedUrl:'https://storage.invalid/feed'};
const response=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json'}});
const draftTable=(draft={published:false,venue:null},reads=[])=>{const q={select:()=>q,eq:()=>q,maybeSingle:async()=>{const row=reads.length?reads.shift():draft;return row instanceof Error?{data:null,error:row}:{data:row,error:null};}};return q;};
const withDraftFrom=(db,draft,reads)=>{const queue=reads?[...reads]:[];return {...db,from(table){assert.equal(table,'post_upload_drafts');return draftTable(draft,queue);}}};
const venueFixture={id:'gers-spillstone',name:'Cafe',category:'cafe',lat:35,lng:139,source:'test',confidence:0.9};
const attachDeps=(attachCalls,{mealLinked=false}={})=>({
  attachDraftVenue:async(_db,_user,postId,venue)=>{attachCalls.push({postId,venueId:venue.id});return true;},
  mealVenueLinkState:async()=>mealLinked?'linked':'absent',
});

test('photo intent without a selected file never reaches the server',async()=>{
 const draft=new PostUploadDraft(async()=>image,async()=>{throw Error('must not request')},async()=>false,()=>id);
 await assert.rejects(draft.submit('meal',[],null,null,'photo'),error=>error instanceof CaptureFailureError&&error.failure.code==='route_97d26acf361a');
});
test('completion failure keeps the same operation and successful uploads for retry',async()=>{
 const ids=[];let encodes=0,puts=0,completes=0;
 const request=async(url,init)=>{
  if(init.method==='POST'){ids.push(JSON.parse(init.body).operation_id);return response({postId:id,uploads:[upload]});}
  if(url==='/api/posts')return ++completes===1?response({},503):response({ok:true});
  puts++;return response({});
 };
 const draft=new PostUploadDraft(async()=>{encodes++;return image},request,async()=>false,()=>id);
 await assert.rejects(draft.submit('meal',[file],null,null,'photo'),error=>error instanceof CaptureFailureError&&error.failure.code==='postCompletionFailed');
 assert.deepEqual(await draft.submit('meal',[file],null,null,'photo'),{postId:id});
 assert.deepEqual(ids,[id,id]);assert.equal(encodes,1);assert.equal(puts,2);assert.equal(completes,2);
});
test('lost upload response is reconciled through exact byte verification',async()=>{
 let verified=0,completed=0;
 const request=async(url,init)=>{
  if(init.method==='POST')return response({postId:id,uploads:[upload]});
  if(url==='/api/posts'){completed++;return response({ok:true});}
  throw Error('response lost');
 };
 const draft=new PostUploadDraft(async()=>image,request,async()=>{verified++;return true},()=>id);
 assert.deepEqual(await draft.submit('meal',[file],null,null,'photo'),{postId:id});assert.equal(verified,2);assert.equal(completed,1);
});
test('an incomplete derivative cannot publish and retry uploads only the missing copy',async()=>{
 let originals=0,feeds=0,completed=0;
 const request=async(url,init)=>{
  if(init.method==='POST')return response({postId:id,uploads:[upload]});
  if(url==='/api/posts'){completed++;return response({ok:true});}
  if(url===upload.originalSignedUrl){originals++;return response({});}
  return ++feeds===1?response({},503):response({});
 };
 const draft=new PostUploadDraft(async()=>image,request,async()=>false,()=>id);
 await assert.rejects(draft.submit('meal',[file],null,null,'photo'),error=>error instanceof CaptureFailureError&&error.failure.code==='error_3b48efca6dca');assert.equal(completed,0);
 await draft.submit('meal',[file],null,null,'photo');assert.equal(originals,1);assert.equal(feeds,2);assert.equal(completed,1);
});
test('a lost publication response returns the already published post on retry',async()=>{
 let reserves=0,puts=0;
 const request=async(url,init)=>{
  if(init.method==='POST')return ++reserves===1?response({postId:id,uploads:[upload]}):response({postId:id,uploads:[],completed:true});
  if(url==='/api/posts')throw Error('response lost');puts++;return response({});
 };
 const draft=new PostUploadDraft(async()=>image,request,async()=>false,()=>id);
 await assert.rejects(draft.submit('meal',[file],null,null,'photo'),/response lost/);
 assert.deepEqual(await draft.submit('meal',[file],null,null,'photo'),{postId:id});assert.equal(puts,2);
});
test('shot manifests are bounded, ordered and valid before reservation',()=>{
 assert.equal(validUploadShots([{position:0,width:10,height:10,phash:'-1'}]),true);
 for(const value of [null,{},[{position:1,width:10,height:10}],[{position:0,width:0,height:10}],[{position:0,width:10,height:10,phash:'x'}]])assert.equal(validUploadShots(value),false);
});
test('publication service delegates only an owner-scoped atomic RPC and propagates failure',async()=>{
 const calls=[];const db=withDraftFrom({async rpc(name,args){calls.push([name,args]);return {data:id,error:null}}});
 assert.equal(await publishUpload(db,'owner',id,'en'),id);assert.deepEqual(calls,[['publish_authored_post',{p_kind:'upload_publish',p_args:{p_operation_id:id,p_user_id:'owner'},p_author_locale:'en'}]]);
 await assert.rejects(publishUpload(withDraftFrom({rpc:async()=>({data:null,error:{message:'missing'}})}),'owner',id,'en'),/could not be completed/);
});
test('an already-published draft tombstone does not re-attach its stored venue',async()=>{
  const calls=[];const attachCalls=[];
  const db=withDraftFrom({async rpc(name,args){calls.push([name,args]);return {data:id,error:null}}}, {published:true,venue:venueFixture});
  assert.equal(await publishUpload(db,'owner',id,'en',async()=>[],attachDeps(attachCalls)),id);
  assert.equal(calls.length,1);assert.equal(attachCalls.length,0);
});
test('publish fails when the draft row cannot be read before publish',async()=>{
  const unpublished={published:false,venue:null,shots:[{position:0,width:10,height:10}],upload_generation:null};
  const db=withDraftFrom({async rpc(){return {data:id,error:null}}},unpublished,[new Error('db down')]);
  await assert.rejects(publishUpload(db,'owner',id,'en',async()=>[]),/could not be completed/);
});
test('publish is not reported as draft-kept when only the post-publish draft read fails',async()=>{
  const unpublished={published:false,venue:venueFixture,shots:[{position:0,width:10,height:10}],upload_generation:null};
  const attachCalls=[];
  const db=withDraftFrom({async rpc(){return {data:id,error:null}}},unpublished,[unpublished,new Error('re-read down')]);
  assert.equal(await publishUpload(db,'owner',id,'en',async()=>[],attachDeps(attachCalls)),id);
  assert.deepEqual(attachCalls,[{postId:id,venueId:venueFixture.id}]);
});
test('first publish still attaches the draft venue when the tombstone keeps venue json',async()=>{
  const before={published:false,venue:venueFixture,shots:[{position:0,width:10,height:10}],upload_generation:null};
  const after={published:true,venue:venueFixture};
  const attachCalls=[];
  const db=withDraftFrom({async rpc(){return {data:id,error:null}}},before,[before,after]);
  assert.equal(await publishUpload(db,'owner',id,'en',async()=>[],attachDeps(attachCalls)),id);
  assert.deepEqual(attachCalls,[{postId:id,venueId:venueFixture.id}]);
});
test('publish still returns the post id when draft venue attach throws after publish',async()=>{
  const before={published:false,venue:venueFixture,shots:[{position:0,width:10,height:10}],upload_generation:null};
  const after={published:true,venue:null};
  const db=withDraftFrom({async rpc(){return {data:id,error:null}}},before,[before,after]);
  assert.equal(await publishUpload(db,'owner',id,'en',async()=>[],{
    attachDraftVenue:async()=>{throw Error('R2 down');},
    mealVenueLinkState:async()=>'absent',
  }),id);
});
test('publish skips draft venue attach when meal venue link cannot be verified',async()=>{
  const before={published:false,venue:venueFixture,shots:[{position:0,width:10,height:10}],upload_generation:null};
  const after={published:true,venue:null};
  const attachCalls=[];
  const db=withDraftFrom({async rpc(){return {data:id,error:null}}},before,[before,after]);
  assert.equal(await publishUpload(db,'owner',id,'en',async()=>[],{...attachDeps(attachCalls),mealVenueLinkState:async()=>'unknown'}),id);
  assert.equal(attachCalls.length,0);
});
test('publish skips draft venue attach when the meal already has a venue link',async()=>{
  const before={published:false,venue:venueFixture,shots:[{position:0,width:10,height:10}],upload_generation:null};
  const after={published:true,venue:null};
  const attachCalls=[];
  const db=withDraftFrom({async rpc(){return {data:id,error:null}}},before,[before,after]);
  assert.equal(await publishUpload(db,'owner',id,'en',async()=>[],{...attachDeps(attachCalls),mealVenueLinkState:async()=>'linked'}),id);
  assert.equal(attachCalls.length,0);
});
test('an expired stage keeps the selected file but starts a fresh operation on explicit retry',async()=>{
 let reserves=0,uuids=0;const ids=[];
 const second='22222222-2222-4222-8222-222222222222';
 const request=async(url,init)=>{
  if(init.method==='POST'){const parsed=JSON.parse(init.body);ids.push(parsed.operation_id);return ++reserves===1?response({error:'The upload draft expired. Your photos were kept; try again.',message_code:'uploadExpired'},410):response({postId:second,uploads:[upload]});}
  return response({ok:true});
 };
 const draft=new PostUploadDraft(async()=>image,request,async()=>false,()=>++uuids===1?id:second);
 await assert.rejects(draft.submit('meal',[file],null,null,'photo'),error=>error instanceof CaptureFailureError&&error.failure.code==='uploadExpired');
 assert.deepEqual(await draft.submit('meal',[file],null,null,'photo'),{postId:second});assert.deepEqual(ids,[id,second]);
});
test('four photos upload with at most two concurrent PUT requests',async()=>{
 const files=Array.from({length:4},(_,i)=>new File(['photo'+i],'photo'+i+'.jpg'));
 const uploads=files.map((_,position)=>({...upload,position,originalPath:`owner/stage/${position}.jpg`,feedPath:`owner/stage/${position}.feed.jpg`,originalSignedUrl:`https://storage.invalid/${position}/original`,feedSignedUrl:`https://storage.invalid/${position}/feed`}));
 let active=0,maximum=0,puts=0,completed=0;
 const request=async(url,init)=>{
  if(init.method==='POST')return response({postId:id,uploads});
  if(url==='/api/posts'){assert.equal(active,0);completed++;return response({ok:true});}
  active++;maximum=Math.max(maximum,active);puts++;await new Promise(r=>setTimeout(r,5));active--;return response({});
 };
 await new PostUploadDraft(async()=>image,request,async()=>false,()=>id).submit('meal',files,null,null,'photo');
 assert.equal(maximum,2);assert.equal(puts,8);assert.equal(completed,1);
});
test('failure waits for all in-flight PUTs before permitting retry',async()=>{
 let release;const gate=new Promise(resolve=>release=resolve);let reserves=0,feedCalls=0,settled=false;
 const request=async(url,init)=>{
  if(init.method==='POST'){reserves++;return response({postId:id,uploads:[upload]});}
  if(url==='/api/posts')return response({ok:true});
  if(url===upload.originalSignedUrl)return response({},503);
  feedCalls++;await gate;return response({});
 };
 const draft=new PostUploadDraft(async()=>image,request,async()=>false,()=>id);
 const first=draft.submit('meal',[file],null,null,'photo');first.catch(()=>{settled=true});
 await new Promise(r=>setTimeout(r,10));assert.equal(settled,false);
 assert.equal(draft.submit('meal',[file],null,null,'photo'),first);assert.equal(reserves,1);assert.equal(feedCalls,1);
 release();await assert.rejects(first,error=>error instanceof CaptureFailureError&&error.failure.code==='error_3b48efca6dca');assert.equal(settled,true);
});

test('retaining an encoded original preserves the prepared operation and acknowledged PUTs',async()=>{
 const encoded=new File([image.original],file.name,{type:'image/jpeg',lastModified:file.lastModified});let encodes=0,puts=0,reserves=0;
 const request=async(url,init)=>{if(init.method==='POST'){reserves++;return response({postId:id,uploads:[upload]});}puts++;return response({ok:true});};
 const draft=new PostUploadDraft(async()=>{encodes++;return image;},request,async()=>false,()=>id);
 await draft.stage('first',[file],null,null);draft.retainFiles([file],[encoded]);await draft.stage('caption changed',[encoded],null,null);
 assert.equal(encodes,1);assert.equal(puts,2);assert.equal(reserves,2);assert.deepEqual((await draft.snapshot()).completed.sort(),[upload.originalPath,upload.feedPath].sort());
});

import{readFileSync}from'node:fs';
import vm from'node:vm';
import ts from'typescript';
function capturePost({audience,defaultAudience,photos=true,upload=null}){
 const sourceFile=new URL('../src/components/CaptureSheet.tsx',import.meta.url),source=readFileSync(sourceFile,'utf8'),ast=ts.createSourceFile(sourceFile.pathname,source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);let post;
 const visit=node=>{if(ts.isVariableDeclaration(node)&&node.name.getText(ast)==='post'&&node.initializer&&ts.isArrowFunction(node.initializer))post=node.initializer.getText(ast);ts.forEachChild(node,visit);};visit(ast);assert.ok(post);
 const calls={stage:[],post:[],errors:[],close:0,refresh:0},exports={};
 vm.runInNewContext(ts.transpileModule('exports.post=('+post+');',{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText,{exports,stillTheirs:()=>true,audience,defaultAudience,effectiveAudience:audience??defaultAudience,effectiveVenue:null,voice:{activeRef:{current:false}},postingRef:{current:false},cameraBusy:false,pendingFilesRef:{current:[]},caption:'Fixture meal',shotsRef:{current:photos?[{file}]:[]},locationEnabled:false,location:null,when:null,notEaten:[],saveAsMeal:false,showOnMapActive:false,operationRef:{current:'same-operation'},upload,isPostBlockingUploadFailure,setPosting(){},setOperationId(){},setError:e=>calls.errors.push(e),tsocial:k=>k,uploadManager:{stage:(files,fields,id)=>{calls.stage.push({files,fields,id});return id;},post:async id=>{calls.post.push(id);return true;}},onClose:()=>calls.close++,router:{refresh:()=>calls.refresh++}});
 return{post:exports.post,calls};
}
for(const [audience,defaultAudience,allowed]of[['only_me',null,true],[null,'followers',true],[null,null,true]])test('real capture post carries explicit or authoritative-default audience '+JSON.stringify({audience,defaultAudience}),async()=>{
 const h=capturePost({audience,defaultAudience});await h.post();assert.equal(h.calls.stage.length,allowed?1:0);assert.equal(h.calls.post.length,allowed?1:0);assert.equal(h.calls.close,allowed?1:0);
 if(allowed){assert.equal(h.calls.stage[0].fields.options.audience,audience??defaultAudience);assert.equal(h.calls.stage[0].id,'same-operation');assert.equal(h.calls.refresh,1);}else assert.deepEqual(h.calls.errors,['loadFailed']);
});

test('text post with a failed default read sends null to authoritative server publication',async()=>{const h=capturePost({audience:null,defaultAudience:null,photos:false});await h.post();assert.equal(h.calls.post.length,1);assert.equal(h.calls.stage[0].files.length,0);assert.equal(h.calls.stage[0].fields.options.audience,null);});
test('a failed storage upload keeps Post off: nothing is staged or posted',async()=>{const h=capturePost({audience:'only_me',defaultAudience:null,upload:{state:'failed',failureKind:'storage',failure:{code:'photoExportFailed'}}});await h.post();assert.deepEqual(h.calls.stage,[]);assert.deepEqual(h.calls.post,[]);assert.equal(h.calls.close,0);assert.deepEqual(h.calls.errors,[]);});
test('a dropped connection leaves Post on: the post retries in the background',async()=>{const h=capturePost({audience:'only_me',defaultAudience:null,upload:{state:'failed',failureKind:'connection'}});await h.post();assert.equal(h.calls.stage.length,1);assert.equal(h.calls.post.length,1);assert.equal(h.calls.close,1);assert.equal(h.calls.refresh,1);});

// #1486: a published meal's photos are in R2 before it becomes visible.
const owner='00000000-0000-4000-8000-0000000000aa';
const mediaDb=(paths,generation=null)=>({from(table){assert.equal(table,'post_upload_drafts');const q={select:()=>q,eq:()=>q,maybeSingle:async()=>({data:{published:false,upload_generation:generation,shots:paths.map((_,position)=>({position,width:10,height:10}))},error:null})};return q;}});
test('publish copies every draft photo and its feed preview to R2 before the publish RPC, and a failed copy publishes nothing',async()=>{
 const order=[];const db=withDraftFrom({async rpc(name){order.push(name);return{data:id,error:null};}});
 assert.equal(await publishUpload(db,'owner',id,'en',async(...args)=>{order.push('mirror:'+args[2]);}),id);
 assert.deepEqual(order,['mirror:'+id,'publish_authored_post']);
 const calls=[];await assert.rejects(publishUpload(withDraftFrom({async rpc(name){calls.push(name);return{data:id,error:null};}}),'owner',id,'en',async()=>{throw Object.assign(Error('R2 down'),{name:'DualMediaWriteFailure'});}),/R2 down/);
 assert.deepEqual(calls,[],'no publication without the R2 copy');
});
test('draft photo mirror: originals and .feed.jpg, byte caps and deadlines; nothing when dual write is off',async()=>{
 const paths=[`${owner}/${id}/0.jpg`,`${owner}/${id}/1.jpg`];const copies=[];
 await mirrorDraftPhotos(mediaDb(paths),owner,id,{dualWrite:()=>true,copy:async(_db,path,read)=>{copies.push([path,read.maxBytes,read.signal instanceof AbortSignal]);}});
 assert.deepEqual(copies,[[paths[0],20*1024*1024,true],[paths[0].replace(/\.jpg$/,'.feed.jpg'),4*1024*1024,true],[paths[1],20*1024*1024,true],[paths[1].replace(/\.jpg$/,'.feed.jpg'),4*1024*1024,true]]);
 const off=[];await mirrorDraftPhotos({from(){throw Error('must not read');}},owner,id,{dualWrite:()=>false,copy:async p=>{off.push(p);}});assert.deepEqual(off,[]);
 await assert.rejects(mirrorDraftPhotos(mediaDb(paths,'invalid/generation'),owner,id,{dualWrite:()=>true,copy:async()=>{}}),/does not belong/);
});

test('a fresh generation draft is mirrored from its reservation before any post_media rows exist',async()=>{
 const generation='30000000-0000-4000-8000-000000000001',copies=[];
 const result=await mirrorDraftPhotos(mediaDb(['photo'],generation),owner,id,{dualWrite:()=>true,copy:async(_db,path)=>{copies.push(path);}});
 assert.deepEqual(copies,[`${owner}/${id}/photos/${generation}/0.jpg`,`${owner}/${id}/photos/${generation}/0.feed.jpg`]);
 assert.deepEqual(result,copies);
});
