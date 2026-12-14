import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
for(const script of ['scripts/r2-backfill.mts','scripts/r2-retire-primary.mts'])test(script+' starts as the real Node24 CLI and validates its arguments',()=>{
 const result=spawnSync(process.execPath,['--import','./scripts/lib/server-only.mjs','--import','tsx',script],{encoding:'utf8',timeout:20000});
 assert.equal(result.status,1);assert.match(result.stderr,/Usage:/);assert.doesNotMatch(result.stderr,/Transform failed|ERR_REQUIRE_ASYNC_MODULE/);
});
