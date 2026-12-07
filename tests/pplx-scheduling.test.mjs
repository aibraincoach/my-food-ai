import test from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';import {readFileSync} from 'node:fs';import {join} from 'node:path';
import {resourceSchedule} from '../tools/mem-guard.mjs';
const source=readFileSync(new URL('../tools/pplx-review.mjs',import.meta.url),'utf8');
const batch=source.slice(source.indexOf('async function runBatchMode('),source.indexOf('\nif (parsed.mode === "single")'))+'\nthis.runBatchMode=runBatchMode;';
const parse=source.slice(source.indexOf('function parseArgs('),source.indexOf('\nfunction parsePrUrl('))+'\nthis.parseArgs=parseArgs;';
test('low memory, high load or unreadable resource facts recommend one job without refusal',()=>{
 const common={tabs:3,floorMb:2048,perTabMb:350,maxLoad:4};
 for(const observed of [{haveMb:2048,load:1},{haveMb:8000,load:5},{haveMb:null,load:null}]){
  const result=resourceSchedule({...common,...observed});assert.equal(result.recommendedTabs,1);assert.equal(result.overloaded,true);
 }
 const healthy=resourceSchedule({...common,haveMb:8000,load:1});assert.equal(healthy.recommendedTabs,3);assert.equal(healthy.overloaded,false);
});
test('a single review is still scheduled when below the requested resource floor',()=>{
 assert.equal(resourceSchedule({tabs:1,floorMb:2048,perTabMb:350,maxLoad:4,haveMb:32,load:100}).recommendedTabs,1);
});
for(const reason of ['pressure','tab-cap'])test(`actual batch runner serializes every requested head under ${reason}`,async()=>{
 const calls=[],exits=[],urls=['https://github.com/example/repo/pull/1','https://github.com/example/repo/pull/2','https://github.com/example/repo/pull/3'];
 const context={mkdirSync(){},join,MAX_TABS:reason==='tab-cap'?1:29,RUNNER_PATH:'/repo/tools/pplx-review.mjs',process:{execPath:'/bin/node',env:{SYNTHETIC:'1'}},
  assertMemory:()=>({recommendedTabs:reason==='pressure'?1:3}),headShaForUrl:url=>'a'.repeat(39)+url.at(-1),captureBasename:(url,head)=>url.at(-1)+'-'+head,
  spawnSync(executable,args,options){calls.push({executable,args,options});return{status:calls.length===2?4:0};},shutdownAll:async code=>exits.push(code),connectBiDi:()=>{throw Error('Parent must not open a browser in sequential mode');}};
 vm.runInNewContext(batch,context);await context.runBatchMode({urls,outDir:'/captures'});
 assert.equal(calls.length,3,'all PRs are processed, including after a failed model proof');assert.deepEqual(exits,[4]);
 for(let i=0;i<3;i++){assert.equal(calls[i].args[0],'/repo/tools/pplx-review.mjs');assert.equal(calls[i].args[1],urls[i]);assert.equal(calls[i].args[2],'a'.repeat(39)+urls[i].at(-1));assert.ok(calls[i].args[3].startsWith('/captures/'));assert.equal(calls[i].options.stdio,'inherit');}
});
test('oversized tab request is accepted for scheduling while malformed URL-count input still fails',()=>{
 const exits=[],context={MAX_TABS:1,console:{error(){}},process:{exit:code=>{exits.push(code);throw Error('invalid args')}}};vm.runInNewContext(parse,context);
 const urls=['https://github.com/example/repo/pull/1','https://github.com/example/repo/pull/2'];const accepted=context.parseArgs(['node','runner','--tabs','2',...urls,'--out','/captures']);assert.equal(accepted.mode,'batch');assert.equal(accepted.urls.length,2);assert.equal(exits.length,0);
 assert.throws(()=>context.parseArgs(['node','runner','--tabs','3',...urls,'--out','/captures']));assert.deepEqual(exits,[2]);
});
