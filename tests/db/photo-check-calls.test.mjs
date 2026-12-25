// #2019: a failed trial photo check is on record, but it is no error of the meal in the owner's lists and counts.
import test from 'node:test';import assert from 'node:assert/strict';import {spawnSync} from 'node:child_process';
test('the error lists show a failed food answer and leave a failed trial check out',{timeout:20000},()=>{
 const url=process.env.TEST_SQL_DATABASE_URL;assert.equal(process.env.MFA_TEST_DISPOSABLE,'1');assert.ok(url&&['127.0.0.1','localhost','[::1]'].includes(new URL(url).hostname));
 const user='72150000-0000-4000-8000-000000000001',post='72150000-0000-4000-8000-000000000002';
 const sql=`begin;
insert into auth.users(id,email,raw_app_meta_data,raw_user_meta_data) values('${user}','photo-check@example.invalid','{}','{}');
insert into public.profiles(id,handle) values('${user}','photocheck7215') on conflict(id) do update set handle=excluded.handle;
insert into public.posts(id,user_id,caption,status) values('${post}','${user}','x','ready');
insert into public.model_calls(post_id,kind,started_at,duration_ms,error) values('${post}','photo_check',now(),5000,'MetaApiError (status 503)');
select 'trial',count(*) from public.admin_console_errors(now()-interval '1 hour',now()+interval '1 minute') e where to_jsonb(e)::text like '%${post}%';
select 'trial person',jsonb_array_length(public.admin_people('UTC',now()+interval '1 minute',array['${user}']::uuid[],1,'${user}')->'person_errors');
insert into public.model_calls(post_id,kind,started_at,duration_ms,error) values('${post}','spark_identify',now(),5000,'MetaApiError (status 503)');
select 'meal',count(*) from public.admin_console_errors(now()-interval '1 hour',now()+interval '1 minute') e where to_jsonb(e)::text like '%${post}%';
select 'meal person',jsonb_array_length(public.admin_people('UTC',now()+interval '1 minute',array['${user}']::uuid[],1,'${user}')->'person_errors');
rollback;`;
 const run=spawnSync('psql',['-XqAt','--dbname',url,'-v','ON_ERROR_STOP=1'],{input:sql,encoding:'utf8',timeout:15000,env:{PATH:process.env.PATH,PGPASSFILE:'/dev/null',PGCONNECT_TIMEOUT:'3'}});
 assert.equal(run.status,0,run.stderr);assert.deepEqual(run.stdout.trim().split('\n'),['trial|0','trial person|0','meal|1','meal person|1']);
});
