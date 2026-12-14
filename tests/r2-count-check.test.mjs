import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {r2CountExitCode} from '../scripts/r2-count-check.mjs';
const good={inventory:3,verified:2,primaryDrafts:0,sourceGone:1,failed:0,missing:0,copiedUncertified:0,referencedNotCopied:0,liveDraftPathsNotInInventory:0,liveUnverified:0,sourceOverwritePolicies:0,shaComplete:true};
const exitFor=summary=>spawnSync(process.execPath,['--input-type=module','-e',`import {r2CountExitCode} from './scripts/r2-count-check.mjs';process.exitCode=r2CountExitCode(${JSON.stringify(summary)});`],{encoding:'utf8'});
test('the count gate exits zero only when verified plus unreferenced source-gone balances inventory',()=>{
 assert.equal(exitFor(good).status,0);assert.equal(r2CountExitCode({...good,verified:1}),1);assert.equal(r2CountExitCode({...good,sourceGone:2}),1);
});
for(const condition of ['failed','missing','copiedUncertified','referencedNotCopied','liveDraftPathsNotInInventory','liveUnverified','sourceOverwritePolicies'])test(condition+' makes the serving-switch gate exit non-zero',()=>{
 const result=exitFor({...good,[condition]:1,r2OnlyReady:true});assert.equal(result.status,1,result.stderr);
});
test('missing, negative, fractional and nonnumeric counts fail closed',()=>{
 for(const value of [undefined,-1,0.5,NaN,'0'])assert.equal(r2CountExitCode({...good,referencedNotCopied:value}),1);
});

test('size-only diagnostics never authorize the read switch',()=>assert.equal(r2CountExitCode({...good,shaComplete:false}),1));
