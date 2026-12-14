import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
const run=sql=>{
 assert.equal(process.env.MFA_TEST_DISPOSABLE,'1');const u=new URL(process.env.TEST_SQL_DATABASE_URL);
 assert.ok(['localhost','127.0.0.1','[::1]'].includes(u.hostname));
 const r=spawnSync('psql',['-XqAt','-v','ON_ERROR_STOP=1'],{input:"begin;set local statement_timeout='10s';"+sql+'rollback;',encoding:'utf8',timeout:20000,
  env:{...process.env,PGHOST:u.hostname,PGPORT:u.port,PGDATABASE:u.pathname.slice(1),PGUSER:decodeURIComponent(u.username),PGPASSWORD:decodeURIComponent(u.password),PGSSLMODE:'disable'}});
 assert.equal(r.status,0,r.stderr);return r.stdout.trim();
};
test('both overwrite policies are gone and only service may inspect or queue primary retirement',()=>{
 assert.equal(run("select count(*) from pg_policies where schemaname='storage' and tablename='objects' and policyname in('media_owner_update','media_avatar_update');"),'0');
 for(const role of ['anon','authenticated'])for(const fn of ['inspect_r2_primary_retirement(text[])','list_r2_primary_staging()','queue_r2_primary_sweep()','fail_r2_primary_staging(text,text)'])
  assert.equal(run(`select has_function_privilege('${role}','public.${fn}','execute');`),'f');
});
test('retirement sees published references, protects live uploads and queues one bounded sweep',()=>{
 run(`do $$declare owner uuid:=gen_random_uuid();post uuid:=gen_random_uuid();draft uuid:=gen_random_uuid();lease uuid:=gen_random_uuid();path text;draft_path text;leftover text;r record;
 begin
 insert into auth.users(id)values(owner);insert into public.profiles(id,handle)values(owner,'r2retire_'||owner);
 insert into public.posts(id,user_id,caption,status)values(post,owner,'retire fixture','ready');
 leftover:=owner::text||'/'||gen_random_uuid()::text||'/0.jpg';
 path:=owner::text||'/'||post::text||'/0.jpg';draft_path:=owner::text||'/'||draft::text||'/0.jpg';
 insert into public.post_media(post_id,storage_path,kind)values(post,path,'photo');
 insert into storage.objects(bucket_id,name,metadata)values('media',path,'{"size":5,"mimetype":"image/jpeg"}'),('media',draft_path,'{"size":5,"mimetype":"image/jpeg"}');
 insert into public.jobs(id,post_id,kind,priority,status,run_after,payload)values(lease,null,'media_cleanup',200,'queued',now()+interval '3 hours',jsonb_build_object('owner_id',owner,'deleted_post_id',draft,'paths',jsonb_build_array(draft_path)));
 insert into public.post_upload_drafts(id,user_id,caption,eaten_at,shots,published,cleanup_job_id)values(draft,owner,'draft',now(),'[]',false,lease);
 select * into r from public.inspect_r2_primary_retirement(array[path]);
 if r.path<>path or not r.referenced or r.protected then raise exception 'Published reference classification is wrong';end if;
 select * into r from public.inspect_r2_primary_retirement(array[draft_path]);
 if not r.protected then raise exception 'Live upload is not protected';end if;
 insert into public.media_r2_copy(path,bytes,sha256)values(path,5,repeat('a',64)),(draft_path,5,repeat('b',64));
 insert into storage.objects(bucket_id,name,metadata)values('media',leftover,'{"size":5,"mimetype":"image/jpeg"}');
 insert into public.media_r2_copy(path,bytes,sha256)values(leftover,5,repeat('c',64));
 insert into public.r2_primary_staging_retry(path)values(path),(draft_path),(leftover);
 if not exists(select 1 from public.list_r2_primary_staging() as s(candidate_path) where s.candidate_path=leftover) then raise exception 'Explicit staging retry not listed';end if;
 if exists(select 1 from public.list_r2_primary_staging() as s(candidate_path) where s.candidate_path=path) then raise exception 'Sweep admitted a referenced original';end if;
 if exists(select 1 from public.list_r2_primary_staging() as s(candidate_path) where s.candidate_path=draft_path) then raise exception 'Live draft admitted to sweep';end if;
 perform public.queue_r2_primary_sweep();perform public.queue_r2_primary_sweep();
 if (select count(*) from public.jobs where kind='media_cleanup' and payload->>'r2_primary_sweep'='true' and status='queued')<>1 then raise exception 'Duplicate sweep queue';end if;
 for counter in 1..5 loop perform public.fail_r2_primary_staging(leftover,'Certified R2 bytes are not verified');end loop;
 if exists(select 1 from public.list_r2_primary_staging() as s(candidate_path) where s.candidate_path=leftover)then raise exception 'Poison row still admitted';end if;
 if not exists(select 1 from public.r2_primary_staging_retry retry where retry.path=leftover and attempts=5 and last_error='Certified R2 bytes are not verified')then raise exception 'Poison row is not visible with failure metadata';end if;
 end$$;`);
});
