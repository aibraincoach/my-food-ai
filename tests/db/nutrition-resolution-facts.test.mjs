import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import {spawnSync} from 'node:child_process';
for(const name of ['resolution-facts','resolution-facts-behavior'])test(name+' on a disposable database',()=>{
 const url=process.env.TEST_SQL_DATABASE_URL;assert.equal(process.env.MFA_TEST_DISPOSABLE,'1');assert.ok(['127.0.0.1','localhost','[::1]'].includes(new URL(url).hostname));
 const input=fs.readFileSync(new URL('../fixtures/'+name+'.sql',import.meta.url),'utf8');const r=spawnSync('psql',['-X','-qAt','-v','ON_ERROR_STOP=1','-d',url],{input,encoding:'utf8',timeout:15000});assert.ifError(r.error);assert.equal(r.status,0,r.stderr);
});
