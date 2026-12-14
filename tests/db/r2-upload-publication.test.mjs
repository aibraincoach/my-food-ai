// Explicit integration: disposable local Supabase + a generated private R2 prefix.
// TEST_R2_FLOW=1 node scripts/test.mjs --db tests/db/r2-upload-publication.test.mjs
// Supply R2_* service credentials; only this test's random owner/post paths are removed.
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {createClient} from '@supabase/supabase-js';
import {createAdminClient} from '../../src/lib/supabase/admin.ts';
import {reserveUpload,publishUpload} from '../../src/lib/posts/upload-draft.ts';
import {configuredR2MediaStore} from '../../src/lib/media/store/write-server.ts';
import cleanupModule from '../../src/lib/worker/jobs/media_cleanup.ts';
const cleanupMedia=typeof cleanupModule==='function'?cleanupModule:cleanupModule.default;
import {serviceMediaStore} from '../../src/lib/media/store/supabase-server.ts';

test('reserve, upload and publish copies real draft bytes to R2 and retires Supabase staging',{skip:process.env.TEST_R2_FLOW!=='1'},async()=>{
 assert.equal(process.env.MFA_TEST_DISPOSABLE,'1');
 assert.ok(['localhost','127.0.0.1','[::1]'].includes(new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).hostname));
 const prior=process.env.MEDIA_WRITE_MODE,priorRead=process.env.MEDIA_READ_MODE;process.env.MEDIA_WRITE_MODE='r2-only';process.env.MEDIA_READ_MODE='r2';
 const admin=createAdminClient(),owner=createClient(process.env.NEXT_PUBLIC_SUPABASE_URL,process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
 const auth=await owner.auth.signInWithPassword({email:process.env.TEST_USER_EMAIL,password:process.env.TEST_USER_PASSWORD});
 assert.equal(auth.error,null);const user=auth.data.user.id,id=randomUUID();let paths=[],r2;
 try{
  r2=await configuredR2MediaStore();
  const empty=await r2.list(user,{limit:1});assert.equal(empty.error,null);assert.deepEqual(empty.data.entries,[],'dedicated disposable-local owner prefix is test-only and empty');
  const reserved=await reserveUpload(admin,owner,user,{operationId:id,caption:'R2 publication integration',eatenAt:new Date().toISOString(),shots:[{position:0,width:1,height:1}],location:null,notEatenPositions:[],saveAsMeal:false,renderZone:'UTC'},'en');
  assert.equal(reserved.published,false);assert.equal(reserved.uploads.length,1);
  const before=await admin.from('post_media').select('id').eq('post_id',id);assert.equal(before.error,null);assert.deepEqual(before.data,[],'no fake post_media rows before publish');
  const draft=await admin.from('post_upload_drafts').select('shots,upload_generation').eq('id',id).single();assert.equal(draft.error,null);assert.equal(draft.data.shots.length,1);assert.ok(draft.data.upload_generation);
  const upload=reserved.uploads[0];paths=[upload.originalPath,upload.feedPath];
  const bytes=new TextEncoder().encode('r2-real-draft-'+id),sha=createHash('sha256').update(bytes).digest('hex');
  for(const url of [upload.originalSignedUrl,upload.feedSignedUrl]){
   const result=await fetch(url,{method:'PUT',headers:{'Content-Type':'image/jpeg'},body:bytes,signal:AbortSignal.timeout(15000)});
   await result.arrayBuffer();assert.ok(result.ok,'signed upload succeeds');
  }
  assert.equal(await publishUpload(admin,user,id,'en'),id);
  r2=await configuredR2MediaStore();

  for(const path of paths){
   const copy=await r2.download(path);assert.equal(copy.error,null);assert.equal(copy.data.size,bytes.length);
   assert.equal(createHash('sha256').update(new Uint8Array(await copy.data.arrayBuffer())).digest('hex'),sha);
   assert.equal((await serviceMediaStore(admin).download(path)).error?.kind,'missing','Supabase staging is deleted before success');
  }
  // A normal claim happens after the successful publish returns with staging gone.
  const queued=await admin.from('jobs').select('id').eq('post_id',id).eq('kind','analyze').single();
  assert.equal(queued.error,null);
  assert.equal((await admin.from('jobs').update({priority:-32768}).eq('id',queued.data.id)).error,null);
  const claimed=await admin.rpc('claim_owned_job',{p_reader_format:4});
  assert.equal(claimed.error,null);
  assert.equal(claimed.data.id,queued.data.id);
  const screenBefore=await admin.from('post_photo_screens').select('media_id,generation,verdict').eq('post_id',id).single();
  assert.equal(screenBefore.error,null);
  assert.equal(screenBefore.data.verdict,'pending');
  const screened=await admin.rpc('record_photo_screen',{
   p_post:id,p_job:queued.data.id,p_verdict:'none',p_expected:[{
    media_id:screenBefore.data.media_id,generation:screenBefore.data.generation,sha256:sha,
   }],
  });
  assert.equal(screened.error,null);
  assert.equal(screened.data,true);
  const screenQuery=()=>admin.from('post_photo_screens').select('generation,verdict,source_sha256,decided_at').eq('post_id',id).single();
  const decided=await screenQuery();
  assert.equal(decided.error,null);
  assert.equal(decided.data.verdict,'none');
  assert.equal(decided.data.source_sha256,sha);
  assert.ok(decided.data.decided_at);
  assert.equal(decided.data.generation,screenBefore.data.generation);
  assert.equal(await publishUpload(admin,user,id,'en'),id,'a published retry succeeds after staging deletion');
  const afterRetry=await screenQuery();
  assert.equal(afterRetry.error,null);
  assert.deepEqual(afterRetry.data,decided.data,'published retry and absent staging keep the exact screening decision');
  assert.equal((await admin.from('jobs').update({status:'finished',finished_at:new Date().toISOString()}).eq('id',queued.data.id)).error,null);
  const derivatives=[paths[0].replace('.jpg','.sharp-v2-320.webp'),`${user}/${id}/cards/${randomUUID()}/card.png`,`${user}/${id}/masks/${randomUUID()}/0.png`];
  for(const path of derivatives){paths.push(path);assert.equal((await r2.put(path,bytes,{contentType:'image/jpeg',upsert:false})).error,null);}
  assert.equal((await owner.rpc('delete_post',{p_post_id:id,p_paths:[]})).error,null);
  assert.equal((await admin.from('posts').update({deleted_at:new Date(Date.now()-31*86400000).toISOString()}).eq('id',id)).error,null);
  assert.equal((await admin.rpc('purge_deleted_posts')).error,null);
  const job=await admin.from('jobs').select('*').eq('kind','media_cleanup').eq('payload->>deleted_post_id',id).single();assert.equal(job.error,null);
  await cleanupMedia(admin,job.data);
  const gone=await r2.list(`${user}/${id}`,{limit:10});assert.equal(gone.error,null);assert.deepEqual(gone.data.entries,[],'purged meal cleanup discovers and removes R2-only originals, widths, cards and masks');
  assert.equal((await admin.from('jobs').delete().eq('id',job.data.id)).error,null);
 }finally{
  if(paths.length){await serviceMediaStore(admin).remove(paths);if(r2){assert.equal((await r2.remove(paths)).error,null);const left=await r2.list(`${user}/${id}`,{limit:10});assert.equal(left.error,null);assert.deepEqual(left.data.entries,[]);console.log(JSON.stringify({bucket:process.env.R2_BUCKET,testOnlyPrefix:user+'/',randomPostPrefix:user+'/'+id+'/',remainingAfterCleanup:0}));}}
  await admin.from('posts').delete().eq('id',id);await admin.from('post_upload_drafts').delete().eq('id',id).eq('user_id',user);
  await owner.auth.signOut();if(prior===undefined)delete process.env.MEDIA_WRITE_MODE;else process.env.MEDIA_WRITE_MODE=prior;if(priorRead===undefined)delete process.env.MEDIA_READ_MODE;else process.env.MEDIA_READ_MODE=priorRead;
 }
});

test('expired versioned draft cleanup finds staging under its prefix despite legacy job paths',{skip:process.env.TEST_R2_FLOW!=='1'},async()=>{
 assert.equal(process.env.MFA_TEST_DISPOSABLE,'1');
 assert.ok(['localhost','127.0.0.1','[::1]'].includes(new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).hostname));
 const prior=process.env.MEDIA_WRITE_MODE,priorRead=process.env.MEDIA_READ_MODE;
 process.env.MEDIA_WRITE_MODE='r2-only';process.env.MEDIA_READ_MODE='r2';
 const admin=createAdminClient(),primary=serviceMediaStore(admin),id=randomUUID();
 const owner=createClient(process.env.NEXT_PUBLIC_SUPABASE_URL,process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
 const auth=await owner.auth.signInWithPassword({email:process.env.TEST_USER_EMAIL,password:process.env.TEST_USER_PASSWORD});
 assert.equal(auth.error,null);
 const user=auth.data.user.id;
 let paths=[],jobId;
 try{
  const draft=await reserveUpload(admin,owner,user,{operationId:id,caption:'Abandoned versioned draft',eatenAt:new Date().toISOString(),shots:[{position:0,width:1,height:1}],location:null,notEatenPositions:[],saveAsMeal:false,renderZone:'UTC'},'en');
  const upload=draft.uploads[0];paths=[upload.originalPath,upload.feedPath];
  assert.ok(paths.every(path=>path.startsWith(`${user}/${id}/photos/`)));
  const job=await admin.from('jobs').select('*').eq('kind','media_cleanup').eq('payload->>deleted_post_id',id).single();
  assert.equal(job.error,null);jobId=job.data.id;
  assert.ok(job.data.payload.paths.every(path=>!paths.includes(path)));
  const bytes=new TextEncoder().encode('abandoned-versioned-draft-'+id);
  for(const url of [upload.originalSignedUrl,upload.feedSignedUrl]){
   const response=await fetch(url,{method:'PUT',headers:{'Content-Type':'image/jpeg'},body:bytes,signal:AbortSignal.timeout(15000)});
   await response.arrayBuffer();assert.ok(response.ok);
  }
  for(const path of paths)assert.equal((await primary.download(path)).error,null);
  await cleanupMedia(admin,job.data);
  for(const path of paths)assert.equal((await primary.download(path)).error?.kind,'missing');
  const removed=await admin.from('post_upload_drafts').select('id').eq('id',id).maybeSingle();
  assert.equal(removed.error,null);assert.equal(removed.data,null);
 }finally{
  if(paths.length)await primary.remove(paths);
  await admin.from('post_upload_drafts').delete().eq('id',id).eq('user_id',user);
  if(jobId)await admin.from('jobs').delete().eq('id',jobId);
  await owner.auth.signOut();
  if(prior===undefined)delete process.env.MEDIA_WRITE_MODE;else process.env.MEDIA_WRITE_MODE=prior;
  if(priorRead===undefined)delete process.env.MEDIA_READ_MODE;else process.env.MEDIA_READ_MODE=priorRead;
 }
});
