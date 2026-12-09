import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';

test('sitting integration closes its fake server when client setup fails',()=>{
 assert.equal(process.env.MFA_TEST_DISPOSABLE,'1');
 const result=spawnSync(process.execPath,['--import','./scripts/lib/server-only.mjs','--import','./tests/fixtures/local-providers.mjs','--import','tsx','--test','tests/db/sitting-question-pipeline.test.mjs'],{
  env:{...process.env,SUPABASE_SECRET_KEY:''},encoding:'utf8',timeout:15000,maxBuffer:128*1024,
 });
 assert.ifError(result.error,'setup failure must exit without a live fake server or test worker');
 assert.equal(result.signal,null);assert.equal(result.status,1,'the missing key still fails the test');
 assert.match(result.stdout+result.stderr,/supabaseKey is required/);
});
