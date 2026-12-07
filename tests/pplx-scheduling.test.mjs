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
  prNumberFromUrl:url=>url.split('/').at(-1),assertMemory:()=>({recommendedTabs:reason==='pressure'?1:3}),headShaForUrl:url=>'a'.repeat(39)+url.at(-1),captureBasename:(url,head)=>url.at(-1)+'-'+head,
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
test('nonfinite resource observations or configuration serialize work, including arithmetic overflow',()=>{
 const healthy={tabs:3,floorMb:2048,perTabMb:350,maxLoad:4,haveMb:8000,load:1};
 for(const field of Object.keys(healthy))for(const value of [NaN,Infinity,-Infinity]){
  const result=resourceSchedule({...healthy,[field]:value});assert.equal(result.recommendedTabs,1,field);assert.equal(result.overloaded,true,field);
 }
 const overflow=resourceSchedule({...healthy,tabs:Number.MAX_VALUE,perTabMb:Number.MAX_VALUE});assert.equal(overflow.recommendedTabs,1);assert.equal(overflow.overloaded,true);
});
test('sequential batch records malformed URLs and gh lookup errors, then reviews later PRs',async()=>{
 const urls=['https://github.com/example/repo/pull/1','not a PR URL','https://github.com/example/repo/pull/2','https://github.com/example/repo/pull/3'];
 const calls=[],lookups=[],captures=[],exits=[];class ReviewPreflightError extends Error{constructor(message,exitCode){super(message);this.exitCode=exitCode;}}
 const context={ReviewPreflightError,mkdirSync(){},join,MAX_TABS:1,RUNNER_PATH:'/repo/tools/pplx-review.mjs',process:{execPath:'/bin/node',env:{}},console:{error(){}},
  assertMemory:()=>({recommendedTabs:1}),prNumberFromUrl:url=>url.startsWith('https://github.com/')?url.at(-1):null,
  headShaForUrl(url){lookups.push(url);if(url.endsWith('/2'))throw Error('injected gh failure');return'a'.repeat(39)+url.at(-1);},
  captureBasename:(url,head)=>url.at(-1)+'-'+head,writeCapture:(...args)=>captures.push(args),
  spawnSync(executable,args){calls.push(args);return{status:0};},shutdownAll:async code=>exits.push(code),connectBiDi(){throw Error('Sequential parent must never open a browser');}};
 vm.runInNewContext(batch,context);await context.runBatchMode({urls,outDir:'/captures'});
 assert.deepEqual(calls.map(args=>args[1]),[urls[0],urls[3]]);assert.deepEqual(lookups,[urls[0],urls[2],urls[3]]);assert.deepEqual(exits,[2]);
 assert.equal(captures.length,2);assert.equal(captures[0][0],'/captures/mfa-pplx-batch-item-2-preflight.md');assert.equal(captures[1][0],'/captures/mfa-pplx-batch-item-3-preflight.md');
 for(const [,header]of captures){assert.ok(header.includes('no review request submitted'));assert.ok(!header.includes('Head at submission:'));}
 assert.ok(captures[1][2].includes('injected gh failure'));
});
test('sequential child spawn errors do not suppress later requested PRs',async()=>{
 const urls=['https://github.com/example/repo/pull/1','https://github.com/example/repo/pull/2'],calls=[],captures=[],exits=[];
 const context={mkdirSync(){},join,MAX_TABS:1,RUNNER_PATH:'/repo/tools/pplx-review.mjs',process:{execPath:'/bin/node',env:{}},console:{error(){}},assertMemory:()=>({recommendedTabs:1}),prNumberFromUrl:()=>1,
  headShaForUrl:()=> 'a'.repeat(40),captureBasename:url=>url.at(-1),writeCapture:(...args)=>captures.push(args),
  spawnSync(executable,args){calls.push(args[1]);return calls.length===1?{error:Error('spawn unavailable'),status:null}:{status:0};},shutdownAll:async code=>exits.push(code)};
 vm.runInNewContext(batch,context);await context.runBatchMode({urls,outDir:'/captures'});
 assert.deepEqual(calls,urls);assert.deepEqual(exits,[2]);assert.equal(captures.length,1);assert.ok(captures[0][2].includes('spawn unavailable'));
});
test('parallel batch refuses a head moved after its claim before opening any review tab',async()=>{
 const url='https://github.com/example/repo/pull/1556',claimed='a'.repeat(40),moved='b'.repeat(40),claims=[],exits=[];let head=claimed,opens=0;
 class ReviewPreflightError extends Error{constructor(message,exitCode){super(message);this.exitCode=exitCode;}}
 const parsePr=source.slice(source.indexOf('function parsePrUrl('),source.indexOf('\nfunction captureBasename('));
 const bind=source.slice(source.indexOf('function requireCurrentHead('),source.indexOf('\nfunction ghJson('));
 const context={ReviewPreflightError,mkdirSync(){},join,MAX_TABS:5,console:{error(){}},assertMemory:()=>({recommendedTabs:5}),headShaForUrl:()=>head,
  claimReview(prUrl,headAt){claims.push({prUrl,headAt});},connectBiDi:async()=>{head=moved;},openTab:async()=>{opens++;throw Error('Moved head must not open a tab');},shutdownAll:async code=>exits.push(code)};
 vm.runInNewContext(parsePr+'\n'+bind+'\n'+batch,context);await context.runBatchMode({urls:[url],outDir:'/captures'});
 assert.equal(claims.length,1);assert.equal(claims[0].headAt,claimed);assert.equal(opens,0);assert.deepEqual(exits,[6]);
});
