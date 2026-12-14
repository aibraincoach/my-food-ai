// Real PostgreSQL/psql + private R2 I/O. The local-only blank DB owns this UUID root.
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {createClient} from '@supabase/supabase-js';
import {mkdtempSync,writeFileSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {provisionBlankPhotoDatabase} from '../../scripts/lib/test-blank-database.mjs';
import {psqlRead} from '../../scripts/lib/psql-read.mjs';
import {planInventory} from '../../scripts/r2-inventory.mjs';
import {configuredR2MediaStore} from '../../src/lib/media/store/write-server.ts';

test('real count CLI passes balanced SQL certificates and rejects a newly referenced uncopied object',{skip:process.env.TEST_R2_FLOW!=='1'},async()=>{
 assert.equal(process.env.MFA_TEST_DISPOSABLE,'1');
 assert.ok(['localhost','127.0.0.1','[::1]'].includes(new URL(process.env.SUPABASE_DB_URL).hostname));
 assert.ok(['localhost','127.0.0.1','[::1]'].includes(new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).hostname),'Primary storage must be disposable loopback before any write or cleanup');
 const blank=provisionBlankPhotoDatabase();
 const primary=createClient(process.env.NEXT_PUBLIC_SUPABASE_URL,process.env.SUPABASE_SECRET_KEY,{auth:{persistSession:false}}).storage.from('media');
 const draft=randomUUID();
 const user=randomUUID(),post=randomUUID(),path=`${user}/${post}/0.jpg`,feed=path.replace('.jpg','.feed.jpg'),extra=`${user}/${post}/1.png`;
 const label=`${user}/${randomUUID()}/0.jpg`,historicMask=`${user}/${post}/masks/0.png`,baseMask=`${user}/${post}/masks/1.png`;
 const avatarId=randomUUID(),avatars=[96,384].map(width=>`${user}/avatar/${avatarId}/${width}.webp`);
 const nativeObjects=[extra,label,historicMask,baseMask,...avatars];
 const dir=mkdtempSync(join(tmpdir(),'mfa-r2-count-cli-')),inventoryFile=join(dir,'inventory.json');let r2;const draftPath=`${user}/${draft}/0.jpg`;
 // Separate local-only setup helper: no password or URL is placed in argv.
 const url=new URL(blank.url),sql=input=>{
  const result=spawnSync('psql',['-XqAt','-v','ON_ERROR_STOP=1'],{input,encoding:'utf8',timeout:20000,env:{...process.env,PGHOST:url.hostname,PGPORT:url.port,PGDATABASE:url.pathname.slice(1),PGUSER:decodeURIComponent(url.username),PGPASSWORD:decodeURIComponent(url.password),PGSSLMODE:'disable'}});
  assert.equal(result.status,0,result.stderr);return result.stdout;
 };
 try{
  sql(`create schema storage;
   create table public.posts(id uuid,user_id uuid,deleted_at timestamptz,removal_analysis_base jsonb);
   create table public.post_media(post_id uuid,storage_path text,kind text);
   create table public.post_upload_drafts(id uuid,user_id uuid,cleanup_job_id uuid,published boolean,shots jsonb,upload_generation uuid);
   create table public.jobs(id uuid,post_id uuid,kind text,status text,run_after timestamptz,payload jsonb);
   create table public.post_items(post_id uuid,mask_path text,superseded_at timestamptz);
   create table public.profiles(id uuid,avatar_media_id uuid,avatar_large_px int,avatar_size_media_id uuid);
   create table public.label_readings(photo_path text);
   create table public.post_photo_attachments(stage_path text,target_path text,media_id uuid);
   create table storage.objects(id uuid,bucket_id text,name text,metadata jsonb,created_at timestamptz,updated_at timestamptz);
   create table public.media_r2_copy(path text,bytes bigint,sha256 text);`);
  r2=await configuredR2MediaStore();const empty=await r2.list(user,{limit:1});assert.equal(empty.error,null);assert.deepEqual(empty.data.entries,[]);
  const bytes=new TextEncoder().encode('count-cli-'+post),sha=createHash('sha256').update(bytes).digest('hex');
  for(const object of [path,feed])assert.equal((await r2.put(object,bytes,{contentType:'image/jpeg',upsert:false})).error,null);
  sql(`insert into public.posts (id,user_id,deleted_at) values('${post}','${user}',null);
   insert into public.post_media values('${post}','${path}','photo');
   insert into public.post_upload_drafts values('${randomUUID()}','${user}',null,false,'[]',null);
   insert into storage.objects
     select gen_random_uuid(),'media',path,jsonb_build_object('size','${bytes.length}','mimetype','image/jpeg'),now(),now()
     from (values ('${path}'),('${feed}')) seeded(path);
   insert into public.media_r2_copy values('${path}',${bytes.length},'${sha}'),('${feed}',${bytes.length},'${sha}');`);
  const old=process.env.SUPABASE_DB_URL;process.env.SUPABASE_DB_URL=blank.url;
  let snapshot;try{snapshot=JSON.parse(psqlRead(readFileSync(new URL('../../scripts/r2-inventory.sql',import.meta.url),'utf8')));}finally{process.env.SUPABASE_DB_URL=old;}
  writeFileSync(inventoryFile,JSON.stringify({snapshot,chunks:planInventory(snapshot).chunks}),{mode:0o600});
  const cutover=new Date(Date.now()-60000).toISOString();
  const run=out=>spawnSync(process.execPath,['scripts/r2-count-check.mjs',inventoryFile,'--sha','all','--out',join(dir,out)],{encoding:'utf8',timeout:60000,env:{...process.env,SUPABASE_DB_URL:blank.url,MEDIA_R2_ONLY_SINCE:cutover}});
  const positive=run('positive');assert.equal(positive.status,0,positive.stderr+'\n'+positive.stdout);
  const summary=JSON.parse(positive.stdout);assert.equal(summary.verified,2);assert.equal(summary.liveDrafts,1);assert.equal(summary.r2OnlyReady,true);
  sql(`insert into public.post_upload_drafts values('${draft}','${user}',null,false,'[{"position":0}]',null);`);
  assert.equal(run('reserved-no-bytes').status,0,'unuploaded reservation does not block');
  assert.equal((await primary.upload(draftPath,bytes,{contentType:'image/jpeg'})).error,null);
  sql(`insert into storage.objects values(gen_random_uuid(),'media','${draftPath}',jsonb_build_object('size','${bytes.length}','mimetype','image/jpeg'),now(),now());`);
  const staged=run('primary-only-draft');assert.equal(staged.status,0,staged.stderr+'\n'+staged.stdout);
  assert.equal(JSON.parse(staged.stdout).liveUnverified,0,'a live primary stage requires no R2 copy');
  assert.equal((await primary.remove([draftPath])).error,null);
  const lost=run('missing-primary-draft');assert.equal(lost.status,1,lost.stdout);
  assert.equal(JSON.parse(lost.stdout).failedReasons['live-draft-primary-missing'],1);
  sql(`delete from storage.objects where name='${draftPath}';`);
  sql(`insert into public.post_media values('${post}','${extra}','card');
   insert into public.label_readings values('${label}');
   insert into public.post_items values('${post}','${historicMask}',now());
   update public.posts set removal_analysis_base=jsonb_build_object('rows',jsonb_build_array(jsonb_build_object('mask_path','${baseMask}'))) where id='${post}';
   insert into public.profiles values('${user}','${avatarId}',384,'${avatarId}');`);
  const negative=run('negative');assert.equal(negative.status,1,negative.stderr+'\n'+negative.stdout);
  const refused=JSON.parse(negative.stdout);assert.equal(refused.liveReferencedOutsideInventory,nativeObjects.length);assert.equal(refused.liveUnverified,nativeObjects.length);assert.equal(refused.r2OnlyReady,false);
  const refusedPaths=JSON.parse(readFileSync(join(dir,'negative','paths.private.json')));
  assert.deepEqual(refusedPaths.liveRows.filter(row=>row.outcome==='missing').map(row=>row.path).sort(),nativeObjects.slice().sort());
  for(const path of nativeObjects)assert.equal((await r2.put(path,bytes,{contentType:'image/png',upsert:false})).error,null);
  const native=run('native');assert.equal(native.status,0,native.stderr+'\n'+native.stdout);
  const nativePaths=JSON.parse(readFileSync(join(dir,'native','paths.private.json')));
  assert.deepEqual(nativePaths.liveRows.filter(row=>row.r2OnlyNative).map(row=>row.path).sort(),nativeObjects.slice().sort());
 }finally{
  if(r2){assert.equal((await r2.remove([path,feed,...nativeObjects])).error,null);const left=await r2.list(user,{limit:1});assert.equal(left.error,null);assert.deepEqual(left.data.entries,[]);console.log(JSON.stringify({bucket:process.env.R2_BUCKET,testOnlyPrefix:user+'/',remainingAfterCleanup:0,proof:'real-count-cli'}));}
  blank.cleanup();
  assert.equal((await primary.remove([draftPath])).error,null);
 }
});
