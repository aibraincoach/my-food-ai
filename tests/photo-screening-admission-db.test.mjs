import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
const database=process.env.TEST_SQL_DATABASE_URL;
const disposable=process.env.MFA_TEST_DISPOSABLE==='1'&&database&&['127.0.0.1','localhost'].includes(new URL(database).hostname);
test('photo admission is pending, per-generation and fenced; replacements cannot inherit safe decisions',{skip:!disposable},()=>{
 const poster=randomUUID(),other=randomUUID(),post=randomUUID(),job=randomUUID(),photo=randomUUID(),next=randomUUID();
 const sql=`begin;
 set local statement_timeout='10s';set local lock_timeout='1s';
 insert into auth.users(id) values('${poster}'),('${other}');
 insert into public.profiles(id,handle) values('${poster}','screen_${poster.slice(0,8)}'),('${other}','screen_${other.slice(0,8)}');
 insert into public.posts(id,user_id,status,visibility) values('${post}','${poster}','processing','everyone');
 insert into public.jobs(id,post_id,kind,status,payload) values('${job}','${post}','analyze','running','{"post_ownership":true}');
 update public.posts set active_job_id='${job}' where id='${post}';
 insert into public.post_media(id,post_id,storage_path,kind,position) values('${photo}','${post}','${poster}/${post}/0.jpg','photo',0);
 do $proof$
 declare snapshot jsonb;stale jsonb;g uuid;
 begin
 if not exists(select 1 from public.post_photo_screens where media_id='${photo}' and verdict='pending' and not released) then raise exception 'New photo not admitted pending';end if;
 if public.photo_screen_allows('${post}',null) or public.photo_screen_allows('${post}','${other}') then raise exception 'Pending photo admitted an outsider';end if;
 if not public.photo_screen_allows('${post}','${poster}') then raise exception 'Poster denied pending meal';end if;
 if not public.photo_screen_allows('${post}',(select id from public.profiles where role='owner')) and exists(select 1 from public.profiles where role='owner') then raise exception 'Owner denied pending meal';end if;
 if has_table_privilege('authenticated','public.post_photo_screens','update') or has_function_privilege('authenticated','public.record_photo_screen(uuid,uuid,jsonb,text)','execute') or has_function_privilege('service_role','public.photo_screen_allows(uuid,uuid)','execute') then raise exception 'Trusted screening boundary exposed';end if;
 select jsonb_build_array(jsonb_build_object('media_id',media_id,'generation',generation,'sha256',repeat('a',64))),generation into snapshot,g from public.post_photo_screens where media_id='${photo}';
 perform public.record_photo_screen('${post}','${job}',jsonb_build_array(jsonb_build_object('media_id','${photo}','generation',g)),'none');
 if public.photo_screen_allows('${post}',null) then raise exception 'Missing byte digest failed open';end if;
 -- Keep the write and STABLE read in separate SQL statements; boolean
 -- expression evaluation order does not guarantee write-before-read.
 if not public.record_photo_screen('${post}','${job}',snapshot,'none') then raise exception 'None decision rejected';end if;
 if not public.photo_screen_allows('${post}',null) then raise exception 'None did not restore ordinary policy';end if;
 perform public.record_photo_screen('${post}','${job}',snapshot,null);
 if public.photo_screen_allows('${post}',null) then raise exception 'Missing decision failed open';end if;
 perform public.record_photo_screen('${post}','${job}',snapshot,'violence');
 if public.photo_screen_allows('${post}',null) then raise exception 'Flagged decision failed open';end if;
 perform public.record_photo_screen('${post}','${job}',snapshot,'none');
 if public.photo_screen_allows('${post}',null) or not exists(select 1 from public.post_photo_screens where media_id='${photo}' and verdict='violence' and not released and generation=g) then raise exception 'Later model answer released a confirmed flag';end if;
 -- A real content generation reset permits a new decision; dimensions do not.
 update public.post_media set storage_path='${poster}/${post}/new-generation.jpg' where id='${photo}';
 select jsonb_build_array(jsonb_build_object('media_id',media_id,'generation',generation,'sha256',repeat('a',64))),generation into snapshot,g from public.post_photo_screens where media_id='${photo}';
 perform public.record_photo_screen('${post}','${job}',snapshot,'none');
 if not public.photo_screen_allows('${post}',null) then raise exception 'New generation could not be screened';end if;
 update public.post_media set width=100,height=100,photo_secret=replace(gen_random_uuid()::text,'-','') where id='${photo}';
 if not exists(select 1 from public.post_photo_screens where media_id='${photo}' and generation=g and verdict='none') then raise exception 'Metadata/capability update reset screening';end if;
 stale:=snapshot;
 update public.post_media set storage_path='${poster}/${post}/replacement.jpg' where id='${photo}';
 if public.record_photo_screen('${post}','${job}',stale,'none') or public.photo_screen_allows('${post}',null) then raise exception 'Late model decision cleared replacement';end if;
 select jsonb_build_array(jsonb_build_object('media_id',media_id,'generation',generation,'sha256',repeat('a',64))) into snapshot from public.post_photo_screens where media_id='${photo}';
 perform public.record_photo_screen('${post}','${job}',snapshot,'none');
 insert into public.post_media(id,post_id,storage_path,kind,position) values('${next}','${post}','${poster}/${post}/1.jpg','photo',1);
 perform public.record_photo_screen('${post}','${job}',snapshot,'none');
 if public.photo_screen_allows('${post}',null) then raise exception 'Earlier decision cleared newly attached photo';end if;
 update public.jobs set status='finished' where id='${job}';
 begin
  perform public.record_photo_screen('${post}','${job}',snapshot,'none');
  raise exception 'Finished job accepted';
 exception when sqlstate 'PT409' then null;end;
 delete from public.post_media where id='${next}';
 if exists(select 1 from public.post_photo_screens where media_id='${next}') then raise exception 'Removed media retained screen';end if;
 if not public.photo_screen_allows('${post}',null) then raise exception 'Removed pending photo kept obsolete hold';end if;
 end $proof$;
 select 'admission-and-generation-controls-pass';
 rollback;`;
 const output=execFileSync('psql',['-XqAt','--dbname',database,'-v','ON_ERROR_STOP=1'],{input:sql,encoding:'utf8',timeout:20000,maxBuffer:1e6});
 assert.match(output,/admission-and-generation-controls-pass/);
});
