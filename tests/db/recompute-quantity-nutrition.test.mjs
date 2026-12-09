import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';

test('recompute quantity and nutrition commit together with stale-state and privilege fences',()=>{
 const connection=process.env.TEST_SQL_DATABASE_URL;
 assert.ok(connection,'Disposable TEST_SQL_DATABASE_URL required');
 assert.ok(['localhost','127.0.0.1','[::1]'].includes(new URL(connection).hostname),'Disposable loopback database only');
 // The disposable stack migration runner applies0110; do not apply it here.
 const sql=readFileSync(new URL('./recompute-quantity-nutrition.sql',import.meta.url),'utf8');
 execFileSync('/usr/pgsql-17/bin/psql',['-XqAt','-v','ON_ERROR_STOP=1',connection],{
  input:"begin;set local statement_timeout='5s';set local lock_timeout='1s';\n"+sql+'\nrollback;',encoding:'utf8',timeout:10000,
 });
});
