import test from 'node:test';import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';import {randomUUID} from 'node:crypto';
import {createClient} from '@supabase/supabase-js';
const database=process.env.TEST_SQL_DATABASE_URL;
const local=process.env.MFA_TEST_DISPOSABLE==='1'&&database&&['127.0.0.1','localhost'].includes(new URL(database).hostname);
test('local Storage byte replacements reset screening for original and feed objects',{skip:!local,timeout:60000},async()=>{
 const poster=randomUUID(),post=randomUUID(),job=randomUUID(),media=randomUUID(),original=`${poster}/${post}/0.jpg`,feed=`${poster}/${post}/0.feed.jpg`;
 const sql=input=>execFileSync('psql',['-XqAt','--dbname',database,'-v','ON_ERROR_STOP=1'],{input:`set statement_timeout='10s';set lock_timeout='1s';${input}`,encoding:'utf8',timeout:15000,maxBuffer:1e6}).trim();
 const screen=()=>JSON.parse(sql(`select row_to_json(s) from public.post_photo_screens s where media_id='${media}';`));
 const decide=()=>{const s=screen();assert.equal(sql(`select public.record_photo_screen('${post}','${job}','${JSON.stringify([{media_id:media,generation:s.generation,sha256:'b'.repeat(64)}])}'::jsonb,'none');`),'t');return screen();};
 const store=createClient(process.env.NEXT_PUBLIC_SUPABASE_URL,process.env.SUPABASE_SECRET_KEY,{auth:{persistSession:false}}).storage.from('media');
 const put=async(path,bytes)=>{const r=await store.upload(path,Uint8Array.from(bytes),{contentType:'image/jpeg',upsert:true});assert.equal(r.error,null);const read=await store.download(path);assert.equal(read.error,null);assert.deepEqual([...new Uint8Array(await read.data.arrayBuffer())],bytes,'actual local object bytes changed, not just metadata');};
 try{
  sql(`insert into auth.users(id)values('${poster}');insert into public.profiles(id,handle)values('${poster}','screen_${poster.slice(0,8)}') on conflict(id)do nothing;
   insert into public.posts(id,user_id,status,visibility)values('${post}','${poster}','processing','everyone');
   insert into public.jobs(id,post_id,kind,status,payload)values('${job}','${post}','analyze','running','{"post_ownership":true}');update public.posts set active_job_id='${job}'where id='${post}';
   insert into public.post_media(id,post_id,storage_path,kind,position)values('${media}','${post}','${original}','photo',0);`);
  await put(original,[1,2,3]);await put(feed,[4,5,6]);
  for(const [path,bytes]of [[original,[7,8,9]],[feed,[10,11,12]]]){
   const safe=decide();assert.equal(safe.verdict,'none');await put(path,bytes);const changed=screen();assert.equal(changed.verdict,'pending');assert.notEqual(changed.generation,safe.generation);assert.equal(changed.released,false);assert.equal(changed.source_sha256,null);
   assert.equal(sql(`select public.record_photo_screen('${post}','${job}','${JSON.stringify([{media_id:media,generation:safe.generation}])}'::jsonb,'none');`),'f','a stale model decision cannot clear replaced bytes');
  }
  // Content/version writes reset even when size and MIME stay identical.
  let safe=decide();sql(`update storage.objects set metadata=metadata where bucket_id='media'and name='${original}';`);assert.notEqual(screen().generation,safe.generation);
  safe=decide();sql(`update storage.objects set last_accessed_at=clock_timestamp() where bucket_id='media'and name='${original}';`);assert.equal(screen().generation,safe.generation,'access-only metadata is not a replacement');
  sql(`update storage.objects set version=gen_random_uuid()::text where bucket_id='media'and name='${original}';`);assert.notEqual(screen().generation,safe.generation,'native version-only write is covered');
  // Simulate an existing generation's owner release at the foundation boundary.
  sql(`update public.post_photo_screens set released=true,verdict='violence'where media_id='${media}';`);await put(original,[13,14,15]);assert.equal(screen().released,false);
  safe=decide();assert.equal((await store.remove([original])).error,null);assert.notEqual(screen().generation,safe.generation);await put(original,[16,17,18]);assert.equal(screen().verdict,'pending');
  // Historical rows are untouched until the underlying object is replaced.
  sql(`delete from public.post_photo_screens where media_id='${media}';`);assert.equal(sql(`select count(*) from public.post_photo_screens where media_id='${media}';`),'0');await put(feed,[19,20,21]);assert.equal(screen().verdict,'pending');
 }finally{
  await store.remove([original,feed]);sql(`delete from public.posts where id='${post}';delete from auth.users where id='${poster}';`);
 }
});
