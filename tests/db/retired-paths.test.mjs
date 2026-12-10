import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
const run=sql=>{const db=process.env.TEST_SQL_DATABASE_URL;assert.ok(db,'Disposable TEST_SQL_DATABASE_URL required');assert.ok(['localhost','127.0.0.1'].includes(new URL(db).hostname),'Loopback disposable only');return execFileSync('/usr/pgsql-17/bin/psql',['-XqAt','-v','ON_ERROR_STOP=1',db],{input:"begin;set local statement_timeout='8s';set local lock_timeout='1s';"+sql+'rollback;',encoding:'utf8',timeout:15000});};
test('native final catalog has no retired objects/callers, current diagnostics and tile publication remain',()=>{
 const result=run(`do $$declare u uuid:=gen_random_uuid();op uuid:=gen_random_uuid();p uuid;again uuid;key text:=repeat('a',64);n jsonb:='{"calories":0,"protein_g":0,"carbs_g":0,"fat_g":0,"micronutrients":[]}';begin
 if to_regclass('public.composer_drink_readings') is not null or exists(select 1 from pg_proc p join pg_namespace ns on ns.oid=p.pronamespace where ns.nspname='public' and p.proname in('publish_photo_drink_operation','publish_composer_drinks','correct_composer_drinks')) then raise exception 'Retired catalog objects remain';end if;
 if exists(select 1 from pg_proc p join pg_namespace ns on ns.oid=p.pronamespace where ns.nspname='public' and (case when p.prokind='f' then pg_get_functiondef(p.oid) else '' end)~'\\m(composer_drink_readings|publish_photo_drink_operation|publish_composer_drinks|correct_composer_drinks)\\M') then raise exception 'Surviving SQL caller remains';end if;
 if public.freeze_report_events_valid('[{"t":0,"name":"screen","value":"sign-in"}]') or not public.freeze_report_events_valid('[{"t":0,"name":"screen","value":"feed"}]') then raise exception 'Diagnostic whitelist differs';end if;
 insert into auth.users(id)values(u);insert into public.profiles(id,handle)values(u,'retire_'||substr(u::text,1,8));
 p:=public.publish_drink_operation(op,u,key,now(),'water',300,'Water',0,n,'Asia/Tokyo');
 again:=public.publish_drink_operation(op,u,key,now(),'water',300,'Water',0,n,'Asia/Tokyo');
 if p<>again or (select count(*) from public.intake_logs where post_id=p)<>1 or not exists(select 1 from public.intake_logs where post_id=p and ml=300) then raise exception 'Active tile publication changed';end if;
 end$$;select 'RETIRED_PATHS_PASS';`);assert.match(result,/RETIRED_PATHS_PASS/);
});
test('retirement refuses undisposed old readings before dropping data',()=>{
 const migration=readFileSync(new URL('../../supabase/migrations/0121_remove_retired_paths.sql',import.meta.url),'utf8');
 const output=run(`create table public.composer_drink_readings(id uuid primary key);insert into public.composer_drink_readings values(gen_random_uuid());
 do $test$begin begin execute $apply$${migration}$apply$;raise exception 'Undisposed rows removed';exception when invalid_parameter_value then if sqlerrm not like 'Retired drink readings require%' then raise;end if;end;
 if (select count(*) from public.composer_drink_readings)<>1 then raise exception 'Refusal changed historical readings';end if;end$test$;select 'RETIREMENT_GUARD_PASS';`);assert.match(output,/RETIREMENT_GUARD_PASS/);
});
