import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {spawnSync} from 'node:child_process';
test('0097 item alcohol accepts null with caffeine retained and preserves all intake bounds',()=>{
 const u=new URL(process.env.SUPABASE_DB_URL);
 assert.ok(['127.0.0.1','localhost','[::1]'].includes(u.hostname),'Disposable local database only');
 const sql=fs.readFileSync(new URL('../fixtures/unknown-item-alcohol.sql',import.meta.url),'utf8');
 const result=spawnSync('psql',['-XqAt','-v','ON_ERROR_STOP=1'],{input:sql,encoding:'utf8',timeout:10000,env:{PATH:process.env.PATH,PGHOST:u.hostname,PGPORT:u.port,PGDATABASE:u.pathname.slice(1),PGUSER:decodeURIComponent(u.username),PGPASSWORD:decodeURIComponent(u.password),PGSSLMODE:'disable',PGOPTIONS:'-c statement_timeout=5000 -c lock_timeout=1000'}});
 assert.equal(result.status,0,result.stderr);
});
