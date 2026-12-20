import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync,spawn} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
const run=sql=>{const db=process.env.TEST_SQL_DATABASE_URL;assert.ok(db,'Disposable TEST_SQL_DATABASE_URL required');assert.ok(['localhost','127.0.0.1','[::1]'].includes(new URL(db).hostname),'Loopback disposable only');return execFileSync('psql',['-XqAt','-v','ON_ERROR_STOP=1',db],{input:"begin;set local statement_timeout='8s';set local lock_timeout='1s';"+sql+'rollback;',encoding:'utf8',timeout:15000});};
const migrationBody=()=>readFileSync(new URL('../../supabase/migrations/0176_remove_retired_paths.sql',import.meta.url),'utf8').replace(/^begin;$/m,'').replace(/^commit;$/m,'');
test('native final catalog keeps the closed readings table, has no retired functions/callers, current diagnostics and tile publication remain',()=>{
 const result=run(`do $$declare u uuid:=gen_random_uuid();op uuid:=gen_random_uuid();p uuid;again uuid;key text:=repeat('a',64);n jsonb:='{"calories":0,"protein_g":0,"carbs_g":0,"fat_g":0,"micronutrients":[]}';begin
 if to_regclass('public.composer_drink_readings') is null then raise exception 'Kept readings table is missing';end if;
 if exists(select 1 from pg_proc p join pg_namespace ns on ns.oid=p.pronamespace where ns.nspname='public' and p.proname in('publish_photo_drink_operation','publish_composer_drinks','correct_composer_drinks')) then raise exception 'Retired functions remain';end if;
 if exists(select 1 from pg_proc p join pg_namespace ns on ns.oid=p.pronamespace where ns.nspname='public' and (case when p.prokind='f' then pg_get_functiondef(p.oid) else '' end)~'\\m(composer_drink_readings|publish_photo_drink_operation|publish_composer_drinks|correct_composer_drinks)\\M') then raise exception 'Surviving SQL caller remains';end if;
 if public.freeze_report_events_valid('[{"t":0,"name":"screen","value":"sign-in"}]') or not public.freeze_report_events_valid('[{"t":0,"name":"screen","value":"feed"}]') then raise exception 'Diagnostic whitelist differs';end if;
 insert into auth.users(id)values(u);insert into public.profiles(id,handle)values(u,'retire_'||substr(u::text,1,8));
 p:=public.publish_drink_operation(op,u,key,now(),'water',300,'Water',0,n,'Asia/Tokyo');
 again:=public.publish_drink_operation(op,u,key,now(),'water',300,'Water',0,n,'Asia/Tokyo');
 if p<>again or (select count(*) from public.intake_logs where post_id=p)<>1 or not exists(select 1 from public.intake_logs where post_id=p and ml=300) then raise exception 'Active tile publication changed';end if;
 end$$;select 'RETIRED_PATHS_PASS';`);assert.match(result,/RETIRED_PATHS_PASS/);
});
test('retirement keeps the readings table and its rows unchanged and refuses anon, authenticated and service_role',()=>{
 const migration=migrationBody();
 const output=run(`do $test$ declare u uuid:=gen_random_uuid();d uuid:=gen_random_uuid();r uuid:=gen_random_uuid();role text;begin
 insert into auth.users(id)values(u);insert into public.profiles(id,handle)values(u,'keep_'||substr(u::text,1,8));
 insert into public.post_upload_drafts(id,user_id,caption,eaten_at,shots)values(d,u,'kept',now(),'[]');
 insert into public.composer_drink_readings(id,user_id,upload_id,position,state,all_drinks,drinks)values(r,u,d,0,'ready',true,'[{"name":"Water"}]'::jsonb);
 execute $apply$${migration}$apply$;
 if to_regclass('public.composer_drink_readings') is null then raise exception 'Retirement dropped the kept table';end if;
 if (select count(*) from public.composer_drink_readings)<>1 or not exists(select 1 from public.composer_drink_readings where id=r and user_id=u and upload_id=d and position=0 and state='ready' and all_drinks and drinks='[{"name":"Water"}]'::jsonb) then raise exception 'Retirement changed the kept rows';end if;
 if (select relrowsecurity from pg_class where oid='public.composer_drink_readings'::regclass) is not true then raise exception 'Row security left off';end if;
 foreach role in array array['anon','authenticated','service_role'] loop
  if has_table_privilege(role,'public.composer_drink_readings','select') or has_table_privilege(role,'public.composer_drink_readings','insert') or has_table_privilege(role,'public.composer_drink_readings','update') or has_table_privilege(role,'public.composer_drink_readings','delete') then raise exception 'Kept readings still grant % access',role;end if;
  execute format('set local role %I',role);
  begin execute 'select count(*) from public.composer_drink_readings';raise exception '% read the kept readings',role;exception when insufficient_privilege then null;end;
  begin execute format('insert into public.composer_drink_readings(user_id,upload_id,position)values(%L,%L,1)',u,d);raise exception '% wrote the kept readings',role;exception when insufficient_privilege then null;end;
  begin execute 'delete from public.composer_drink_readings';raise exception '% deleted the kept readings',role;exception when insufficient_privilege then null;end;
  execute 'reset role';
 end loop;
 end$test$;select 'KEPT_READINGS_PASS';`);assert.match(output,/KEPT_READINGS_PASS/);
});
test('deleting an account still removes its kept drink readings',()=>{
 const output=run(`do $test$ declare u uuid:=gen_random_uuid();d uuid:=gen_random_uuid();r uuid:=gen_random_uuid();begin
 insert into auth.users(id)values(u);insert into public.profiles(id,handle)values(u,'del_'||substr(u::text,1,8));
 insert into public.post_upload_drafts(id,user_id,caption,eaten_at,shots)values(d,u,'kept',now(),'[]');
 insert into public.composer_drink_readings(id,user_id,upload_id,position,state,all_drinks,drinks)values(r,u,d,0,'ready',true,'[]');
 delete from auth.users where id=u;
 if exists(select 1 from public.composer_drink_readings where id=r) then raise exception 'Account deletion left kept drink readings';end if;
 end$test$;select 'ACCOUNT_DELETE_CASCADE_PASS';`);assert.match(output,/ACCOUNT_DELETE_CASCADE_PASS/);
});
test('a pending old freeze_reports insert is seen by the locked retirement guard',{timeout:20000},async()=>{
 const db=process.env.TEST_SQL_DATABASE_URL;assert.ok(db,'Disposable TEST_SQL_DATABASE_URL required');assert.ok(['localhost','127.0.0.1','[::1]'].includes(new URL(db).hostname),'Loopback disposable only');
 const tag=randomUUID().replaceAll('-',''),schema='test_retirement_lock_'+tag;
 const query=sql=>execFileSync('psql',['-XqAt','-v','ON_ERROR_STOP=1',db],{input:sql,encoding:'utf8',timeout:8000});
 const prior=readFileSync(new URL('../../supabase/migrations/0077_freeze_reports.sql',import.meta.url),'utf8');
 const oldValidator=prior.slice(prior.indexOf('create function public.freeze_report_events_valid'),prior.indexOf('revoke all on function public.freeze_report_events_valid')).replaceAll('public.',schema+'.');
 const source=readFileSync(new URL('../../supabase/migrations/0176_remove_retired_paths.sql',import.meta.url),'utf8');
 // Execute the actual migration, including its transaction, on isolated copies
 // of the locked table. Only the lock wait is extended for this control.
 const migration=source.replaceAll('public.',schema+'.').replace("lock_timeout='1s'","lock_timeout='5s'");
 function session(application){
  const child=spawn('psql',['-XqAt','-v','ON_ERROR_STOP=1',db],{env:{...process.env,PGAPPNAME:application}});let stdout='',stderr='';
  child.stdout.on('data',chunk=>{stdout+=chunk;});child.stderr.on('data',chunk=>{stderr+=chunk;});
  const done=new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',code=>resolve({code,stdout,stderr}));});
  return{child,done,output:()=>stdout};
 }
 let writer,migrator;
 try{
  query(`create schema ${schema};${oldValidator}create table ${schema}.composer_drink_readings(id uuid primary key);create table ${schema}.freeze_reports(events jsonb check(${schema}.freeze_report_events_valid(events)));`);
  writer=session('retirement_writer_'+tag);
  writer.child.stdin.write(`begin;insert into ${schema}.freeze_reports values('[{"t":0,"name":"screen","value":"sign-in"}]'::jsonb);select 'WRITER_READY';\n`);
  const readyDeadline=Date.now()+3000;while(!writer.output().includes('WRITER_READY')&&Date.now()<readyDeadline)await delay(20);assert.match(writer.output(),/WRITER_READY/);
  const application='retirement_migration_'+tag;migrator=session(application);migrator.child.stdin.end(migration);
  let blocked=false;const waitDeadline=Date.now()+3000;while(Date.now()<waitDeadline){if(query(`select coalesce(wait_event_type,'') from pg_stat_activity where application_name='${application}'`).trim()==='Lock'){blocked=true;break;}await delay(20);}
  assert.equal(blocked,true,'migration waits for the old writer before the absence check');
  writer.child.stdin.end('commit;\n');assert.equal((await writer.done).code,0);
  const result=await migrator.done;assert.notEqual(result.code,0,'committed old row refuses retirement');assert.match(result.stderr,/Retired diagnostic events require/);
  assert.equal(query(`select count(*) from ${schema}.freeze_reports`).trim(),'1','refusal preserves the committed old row');
 }finally{
  for(const item of [writer,migrator])if(item&&item.child.exitCode===null){item.child.kill('SIGTERM');await item.done;}
  query(`drop schema if exists ${schema} cascade;`);
 }
});
