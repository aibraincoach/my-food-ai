import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
test('all effective public functions reject retrying stale-state codes',{skip:!process.env.TEST_SQL_DATABASE_URL},()=>{
 const url=new URL(process.env.TEST_SQL_DATABASE_URL);assert.ok(['127.0.0.1','localhost'].includes(url.hostname),'disposable database only');
 const r=spawnSync('psql',['-XqAt','-v','ON_ERROR_STOP=1','--dbname',url.href],{input:"begin read only;set local statement_timeout='5s';select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.prokind='f' and p.prosrc ~* '40001|serialization_failure';commit;",encoding:'utf8',timeout:10000});
 assert.equal(r.status,0);assert.equal(r.stdout.trim(),'0');
});
