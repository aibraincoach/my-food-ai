import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import{spawnSync}from'node:child_process';
test('food-photo removal contracts on an isolated local database',()=>{
 const url=process.env.TEST_SQL_DATABASE_URL;assert.equal(process.env.MFA_TEST_DISPOSABLE,'1');assert.ok(['localhost','127.0.0.1','[::1]'].includes(new URL(url).hostname));
 const input=fs.readFileSync(new URL('./remove-food-photo.sql',import.meta.url),'utf8');const result=spawnSync('psql',['-XqAt','-v','ON_ERROR_STOP=1','-d',url],{input,encoding:'utf8',timeout:15000});assert.ifError(result.error);assert.equal(result.status,0,result.stderr);
});
