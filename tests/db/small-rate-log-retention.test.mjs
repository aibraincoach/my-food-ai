// AUTHORED UNRUN: disposable loopback DB only; every fixture change rolls back.
import test from 'node:test';import assert from 'node:assert/strict';import {spawnSync} from 'node:child_process';
test('small rate-log retention bounds TOTAL deletion, preserves active caps and excludes live ledgers',{timeout:15000},()=>{
 assert.equal(process.env.MFA_TEST_DISPOSABLE,'1');const url=process.env.SUPABASE_DB_URL;assert.ok(url&&['127.0.0.1','localhost','[::1]'].includes(new URL(url).hostname));
 const sql=`begin;set local statement_timeout='5s';set local lock_timeout='1s';
 insert into auth.users(id,email)values('15651565-0000-4000-8000-000000000001','retention-owned@example.invalid');
 insert into public.profiles(id,handle)values('15651565-0000-4000-8000-000000000001','retention_owned_1565');
 insert into public.agent_tokens(id,user_id,name,token_hash,token_last4)values('15651565-0000-4000-8000-000000000002','15651565-0000-4000-8000-000000000001','owned','retention_owned_1565','1565');
 -- Make test inventory exclusive inside this rollback transaction, not by shared fixture adoption.
 delete from public.agent_token_hits;delete from public.social_search_hits;delete from public.meal_link_failures;
 insert into public.agent_token_hits select '15651565-0000-4000-8000-000000000002',now()-interval '2 days'-g*interval '1 minute',1 from generate_series(1,5)g;
 insert into public.agent_token_hits values('15651565-0000-4000-8000-000000000002',date_trunc('minute',now()),60);
 insert into public.social_search_hits values('15651565-0000-4000-8000-000000000001',now()-interval '2 days',30);
 insert into public.meal_link_failures select repeat('a',64),now()-interval '2 days'-g*interval '1 minute',31 from generate_series(1,5)g;
 insert into public.meal_link_failures values(repeat('a',64),date_trunc('minute',now()),31);
 do $$declare r jsonb;before_calls bigint;begin
 select count(*)into before_calls from public.user_call_hits;
 if has_function_privilege('anon','public.retention_small_rate_logs_batch(integer)','execute')or has_function_privilege('authenticated','public.retention_small_rate_logs_batch(integer)','execute')or not has_function_privilege('service_role','public.retention_small_rate_logs_batch(integer)','execute')then raise exception 'retention ACL';end if;
 r:=public.retention_small_rate_logs_batch(5);
 -- Shares 2/2/1; social has only one expired row: deletion is FOUR, never five per table.
 if r<>jsonb_build_object('agent_token_hits',2,'social_search_hits',1,'meal_link_failures',1,'total',4)then raise exception 'batch total mismatch';end if;
 if (select hits from public.agent_token_hits where minute>=now()-interval '1 day')<>60 or(select failures from public.meal_link_failures where minute>=now()-interval '1 day')<>31 then raise exception 'active cap changed';end if;
 if(select count(*)from public.user_call_hits)<>before_calls then raise exception 'entitlement modified';end if;
 begin perform public.retention_small_rate_logs_batch(0);raise exception 'zero accepted';exception when invalid_parameter_value then null;end;
 begin perform public.retention_small_rate_logs_batch(1001);raise exception 'large accepted';exception when invalid_parameter_value then null;end;
 end$$;
 set local role service_role;select public.retention_small_rate_logs_batch(1000);reset role;
 do $$begin if exists(select 1 from public.agent_token_hits where minute<now()-interval '1 day')or exists(select 1 from public.meal_link_failures where minute<now()-interval '1 day')then raise exception 'expired rows remain';end if;end$$;
 rollback;`;
 const result=spawnSync('psql',['-XqAt','-v','ON_ERROR_STOP=1','--dbname',url],{input:sql,encoding:'utf8',timeout:12000});assert.ifError(result.error);assert.equal(result.status,0,result.stderr);
});
