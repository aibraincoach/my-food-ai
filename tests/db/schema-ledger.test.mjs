// AUTHORED UNRUN. Run only after the complete disposable migration replay.
import test from'node:test';import assert from'node:assert/strict';import{spawnSync}from'node:child_process';import{readFileSync}from'node:fs';
test('literal ledger seed equals build versions; RLS/service SELECT and client denial are effective',()=>{
 const url=process.env.TEST_SQL_DATABASE_URL;assert.equal(process.env.MFA_TEST_DISPOSABLE,'1');assert.ok(url&&['127.0.0.1','localhost','[::1]'].includes(new URL(url).hostname));
 const versions=JSON.parse(readFileSync('src/lib/health/schema-versions.json','utf8'));
 const sql=`begin;set local statement_timeout='5s';do $$begin
 if(select jsonb_agg(version order by version)from public.schema_ledger)is distinct from '${JSON.stringify(versions)}'::jsonb then raise exception 'Seed/build mismatch';end if;
 if not(select relrowsecurity from pg_class where oid='public.schema_ledger'::regclass)then raise exception 'RLS missing';end if;
 if exists(select 1 from pg_policies where schemaname='public'and tablename='schema_ledger')then raise exception 'Unexpected client policy';end if;
 if has_table_privilege('anon','public.schema_ledger','SELECT')or has_table_privilege('authenticated','public.schema_ledger','SELECT')or has_table_privilege('authenticated','public.schema_ledger','INSERT')then raise exception 'Client privileges';end if;
 end$$;
 set local role authenticated;do $$begin begin perform 1 from public.schema_ledger;raise exception 'Client read succeeded';exception when insufficient_privilege then null;end;end$$;reset role;
 set local role service_role;select count(*)from public.schema_ledger;reset role;rollback;`;
 const r=spawnSync('psql',['-XqAt','-v','ON_ERROR_STOP=1','--dbname',url],{input:sql,encoding:'utf8',timeout:10000,env:{PATH:process.env.PATH,PGPASSFILE:'/dev/null',PGCONNECT_TIMEOUT:'3'}});assert.ifError(r.error);assert.equal(r.status,0,r.stderr);assert.equal(Number(r.stdout.trim()),versions.length);
});
