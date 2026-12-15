import test from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';import {readFileSync} from 'node:fs';import {join} from 'node:path';
import {resourceSchedule} from '../tools/mem-guard.mjs';
const source=readFileSync(new URL('../tools/pplx-review.mjs',import.meta.url),'utf8');
const batch=source.slice(source.indexOf('async function runBatchMode('),source.indexOf('\nif (parsed.mode === "single")'))+'\nthis.runBatchMode=runBatchMode;';
const finish=source.slice(source.indexOf('async function finishReview('),source.indexOf('\nasync function connectBiDi('));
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

// Execute the actual batch function with entirely offline IO; each tab carries
// its own requested URL/head, and owner contexts are deliberately outside ours.
async function parallelFixture({pressureAt=Infinity,failure,reuse=false,rejectClose=false,count=3,reviewError,receiptError,waveCapacity=3}={}){
 const urls=['https://github.com/example/repo/pull/1','https://github.com/example/repo/pull/2','https://github.com/example/repo/pull/3'].slice(0,count);
 if(failure==='url')urls[1]='invalid-url';
 const events=[],captures=[],claims=[],lookups=[],submissions=[],receipts=[],reused=[],exits=[],owned=new Set(),checks=new Map();let samples=0,nextContext=0,rejectedContext;const retainedAtShutdown=[],errors=[];
 const originalReceipt={body:'Head at submission: '+'b'.repeat(40)+'\nModel proof: model_preference = gemini4hydrogen\nAnswer model: Gemini 4 Hydrogen\nOriginal full receipt',url:'https://github.com/example/repo/pull/2#issuecomment-original'};
 const state=source.slice(source.indexOf('function makeTabState('),source.indexOf('\nfunction submissionExpired('));
 const close=source.slice(source.indexOf('async function closeTabContext('),source.indexOf('\nasync function endSession('));
 class ReviewPreflightError extends Error{constructor(message,exitCode=2){super(message);this.exitCode=exitCode;}}
 const context={ReviewPreflightError,LIMIT_MS:120000,CLOSE_TIMEOUT_MS:5000,ws:{readyState:1},openTabContexts:owned,mkdirSync(){},join,MAX_TABS:29,console:{error:message=>errors.push(String(message)),log(){}},
  assertMemory({tabs}){const recommendedTabs=++samples>=pressureAt?1:samples===1?3:waveCapacity;events.push({kind:'schedule',recommendedTabs,tabs});return{recommendedTabs};},
  prNumberFromUrl:url=>url.startsWith('https://github.com/')?url.at(-1):null,
  headShaForUrl(url){lookups.push(url);if(failure==='lookup'&&url===urls[1])throw Error('lookup failed');return String.fromCharCode(96+Number(url.at(-1))).repeat(40);},
  requireCurrentHead(url,head){assert.equal(head,String.fromCharCode(96+Number(url.at(-1))).repeat(40));const n=(checks.get(url)||0)+1;checks.set(url,n);if(url===urls[1]&&(failure==='head'||failure==='after-claim-head'&&n===2))throw new ReviewPreflightError('head moved',6);},
  claimReview(url,head){claims.push({url,head});if(failure==='claim'&&url===urls[1])throw Error('claim failed');if(reuse&&url===urls[1])return originalReceipt;},
  captureBasename:(url,head)=>url.at(-1)+'-'+head,writeCapture:(...args)=>captures.push(args),
  writeReusedReceipt(out,head,receipt){reused.push({out,head,receipt});},
  connectBiDi:async()=>events.push({kind:'connect'}),
  openTab:async()=>{const id='owned-'+(++nextContext);owned.add(id);events.push({kind:'open',id});return id;},
  waitAskInput:async tab=>{if(reviewError&&tab.prUrl===urls[0])throw reviewError;return true;},submissionExpired:()=>false,send:async(method,{context:id}={})=>{
   if(method!=='browsingContext.close')return;
   assert.ok(owned.has(id),'only this run owns the closed context');
   if(rejectClose&&!rejectedContext)rejectedContext=id;
   if(rejectClose==='all'||id===rejectedContext){events.push({kind:'close-rejected',id});throw Error('close acknowledgement rejected');}
   events.push({kind:'close',id});
  },ensureModel:async()=>({ok:true}),installFetchHook:async()=>{},typePrompt:async()=>({ok:true}),
  pressEnter:async tab=>{assert.ok(owned.has(tab.context));events.push({kind:'submit',id:tab.context,ownedCount:owned.size});submissions.push({url:tab.prUrl,head:tab.headAt});tab.submitted=true;return true;},
  async pollAnswer(tab){
   if(receiptError&&tab.prUrl===urls[1])await new Promise(resolve=>setImmediate(resolve));
   assert.ok(owned.has(tab.context),'answer must finish before its tab closes');
   return {ok:true,header:'Head at submission: '+tab.headAt+'\nModel proof: model_preference = gemini4hydrogen',text:'offline answer'};
  },
  postReceipt(tab,header,text){
   if(receiptError&&tab.prUrl===urls[0])throw new ReviewPreflightError('receipt head or model changed',receiptError);
   events.push({kind:'receipt',id:tab.context});
   receipts.push({url:tab.prUrl,head:tab.headAt,header,text});
  },
  recordFailure(tab,result){captures.push([tab.outPath,result.header,result.text]);errors.push(result.message);},
  shutdownAll:async code=>{retainedAtShutdown.push(...owned);exits.push(code);}};
 vm.runInNewContext(close+'\n'+state+'\n'+finish+'\n'+batch,context);await context.runBatchMode({urls,outDir:'/captures'});
 if(!rejectClose)assert.equal(owned.size,0,'all newly opened owned contexts close');
 return{urls,events,captures,claims,lookups,submissions,receipts,reused,originalReceipt,exits,retainedAtShutdown,errors};
}
for(const [when,pressureAt]of [['after healthy initial preflight',2],['during opening after two owned tabs',5]])test(`later pressure reduces actual review concurrency ${when}`,async()=>{
 const result=await parallelFixture({pressureAt});
 assert.deepEqual(result.submissions.map(x=>x.url),result.urls);
 assert.equal(new Set(result.submissions.map(x=>x.url)).size,3,'every requested review submits exactly once');
 assert.ok(result.events.filter(x=>x.kind==='submit').every(x=>x.ownedCount===1),'pressure leaves only one owned context at every submission');
 assert.equal(result.claims.length,3,'requeued pairs do not acquire duplicate claims');
 for(const pair of result.submissions)assert.deepEqual(pair,{url:pair.url,head:String.fromCharCode(96+Number(pair.url.at(-1))).repeat(40)});
 if(pressureAt===5){const firstSubmit=result.events.findIndex(x=>x.kind==='submit');assert.ok(result.events.slice(0,firstSubmit).some(x=>x.kind==='close'),'close excess unsubmitted owned context before first submission');}
 assert.deepEqual(result.exits,[0]);assert.equal(result.receipts.length,3);
});
for(const failure of ['url','lookup','head','claim','after-claim-head'])test(`healthy parallel ${failure} failure records its item and continues unrelated reviews`,async()=>{
 const result=await parallelFixture({failure});
 assert.deepEqual(result.submissions.map(x=>x.url),[result.urls[0],result.urls[2]]);
 assert.equal(result.captures.filter(x=>x[0].endsWith('batch-item-2-preflight.md')).length,1);
 const capture=result.captures.find(x=>x[0].endsWith('batch-item-2-preflight.md'));assert.ok(capture[1].includes('no review request submitted'));assert.ok(capture[1].includes('Requested PR: '+result.urls[1]));
 assert.ok(capture[1].includes('Requested source head: '+(['url','lookup'].includes(failure)?'unknown':'b'.repeat(40))));
 assert.deepEqual(result.exits,[['head','after-claim-head'].includes(failure)?6:2]);
 assert.equal(result.receipts.length,2);assert.ok(result.lookups.includes(result.urls[2]),'later PR still visited');
});
for(const receiptError of [6,4])test('receipt failure '+receiptError+' is isolated to its tab and later waves still run',async()=>{
 const result=await parallelFixture({receiptError,waveCapacity:2});
 assert.deepEqual(result.exits,[receiptError]);
 assert.deepEqual(result.submissions.map(x=>x.url),result.urls);
 assert.deepEqual(result.receipts.map(x=>x.url),result.urls.slice(1));
 const siblingPost=result.events.findIndex(x=>x.kind==='receipt'&&x.id==='owned-2');
 const siblingClose=result.events.findIndex(x=>x.kind==='close'&&x.id==='owned-2');
 assert.ok(siblingPost>=0&&siblingClose>siblingPost);
 const [,header,text]=result.captures.findLast(([path])=>path.endsWith('1-'+'a'.repeat(40)+'.md'));
 assert.match(header,/Head at submission: a{40}/);
 assert.match(header,/model_preference = gemini4hydrogen/);
 assert.match(header,/receipt head or model changed/);
 assert.equal(text,'offline answer');
});

test('later pressure preserves reused receipt identity and exact original head/model provenance',async()=>{
 const result=await parallelFixture({pressureAt:2,reuse:true});
 assert.equal(result.reused.length,1);assert.equal(result.reused[0].receipt,result.originalReceipt);
 assert.equal(result.reused[0].head,'b'.repeat(40));assert.ok(result.reused[0].receipt.body.includes('Gemini 4 Hydrogen'));
 assert.deepEqual(result.submissions.map(x=>x.url),[result.urls[0],result.urls[2]]);assert.equal(result.claims.length,3);assert.deepEqual(result.exits,[0]);
});

for(const [stage,pressureAt]of [['shrink',5],['turnover',2]])test(`unconfirmed owned close during ${stage} stops replacement work and retains shutdown ownership`,async()=>{
 const result=await parallelFixture({pressureAt,rejectClose:true});
 assert.deepEqual(result.exits,[2]);assert.equal(result.retainedAtShutdown.length,1,'failed context remains registered for shutdown retry');
 const failedAt=result.events.findIndex(x=>x.kind==='close-rejected');assert.ok(failedAt>=0);
 assert.ok(!result.events.slice(failedAt+1).some(x=>x.kind==='open'||x.kind==='submit'),'no replacement tab or submission follows an unconfirmed close');
 assert.equal(result.submissions.length,stage==='shrink'?0:1,'turnover retains its completed submission without duplicating it');
 assert.equal(result.receipts.length,stage==='shrink'?0:1);
 const cleanup=result.captures.filter(x=>x[0].endsWith('.cleanup.md'));assert.equal(cleanup.length,1);
 assert.ok(cleanup[0][1].includes('Requested source head: '));assert.ok(cleanup[0][1].includes('Review submitted: '+(stage==='turnover')));
 assert.ok(cleanup[0][2].includes('close acknowledgement rejected'));
 if(stage==='turnover')assert.ok(result.captures.some(x=>!x[0].endsWith('.cleanup.md')),'the completed original receipt capture is retained');
});

test('actual close helper retains rejected/disconnected ownership and cannot close owner contexts',async()=>{
 const close=source.slice(source.indexOf('async function closeTabContext('),source.indexOf('\nasync function endSession('));
 const owned=new Set(['owned']),requests=[];let reject=true;
 const context={openTabContexts:owned,ws:{readyState:1},CLOSE_TIMEOUT_MS:5000,send:async(method,params)=>{requests.push({method,params});if(reject)throw Error('not acknowledged');}};
 vm.runInNewContext(close+'\nthis.close=closeTabContext;',context);
 await assert.rejects(context.close('owner-tab'),/not owned/);assert.equal(requests.length,0,'unrelated owner context never sent to close');
 await assert.rejects(context.close('owned'),/not acknowledged/);assert.ok(owned.has('owned'));
 context.ws.readyState=3;await assert.rejects(context.close('owned'),/connection unavailable/);assert.ok(owned.has('owned'));assert.equal(requests.length,1);
 context.ws.readyState=1;reject=false;await context.close('owned');assert.equal(owned.size,0,'only acknowledgement releases ownership');
});

for(const originalCode of [0,1,6])test(`shutdown retries every owned context and preserves original nonzero code ${originalCode}`,async()=>{
 const cleanup=source.slice(source.indexOf('async function closeTabContext('),source.indexOf('\nfunction writeCapture('));
 const owned=new Set(['rejected','closable']),requests=[],exits=[],errors=[];
 const context={openTabContexts:owned,ws:{readyState:1,close(){}},CLOSE_TIMEOUT_MS:5000,HARD_EXIT_MS:10000,sessionOpen:false,
  setTimeout:()=>1,clearTimeout(){},console:{error:message=>errors.push(message)},process:{exit:code=>exits.push(code)},
  send:async(method,{context:id})=>{requests.push(id);if(id==='rejected')throw Error('close not acknowledged');}};
 vm.runInNewContext(cleanup+'\nthis.shutdown=shutdownAll;',context);await context.shutdown(originalCode);
 assert.deepEqual(requests,['rejected','closable']);assert.deepEqual([...owned],['rejected']);assert.deepEqual(exits,[originalCode||2]);assert.ok(errors.some(x=>x.includes('cleanup unconfirmed')));
});

test('single-review close failure keeps the completed head-bound capture and records cleanup separately',async()=>{
 const single=source.slice(source.indexOf('async function runSingleMode('),source.indexOf('\nasync function runBatchMode('));
 const captures=[],exits=[],head='a'.repeat(40),url='https://github.com/example/repo/pull/1556';
 const context={console:{error(){}},requireCurrentHead(){},claimReview(){},assertMemory(){},connectBiDi:async()=>{},openTab:async()=> 'owned-single',makeTabState:state=>state,
  runSingleReview:async tab=>{captures.push([tab.outPath,'original full head/model receipt']);return 0;},
  closeTabContext:async()=>{throw Error('close not acknowledged');},writeCapture:(...args)=>captures.push(args),shutdownAll:async code=>exits.push(code)};
 vm.runInNewContext(single+'\nthis.single=runSingleMode;',context);await context.single({prUrl:url,headAt:head,out:'/captures/result.md'});
 assert.deepEqual(exits,[2]);assert.equal(captures.length,2);assert.deepEqual(captures[0],['/captures/result.md','original full head/model receipt']);
 assert.equal(captures[1][0],'/captures/result.md.cleanup.md');assert.ok(captures[1][1].includes(head));assert.ok(captures[1][2].includes('not acknowledged'));
});

test('two-tab wave attempts both rejected closes and preserves both original review receipts',async()=>{
 const result=await parallelFixture({count:2,rejectClose:'all'});
 assert.deepEqual(result.exits,[2]);assert.equal(result.submissions.length,2);assert.equal(result.receipts.length,2);
 assert.deepEqual(result.events.filter(x=>x.kind==='close-rejected').map(x=>x.id),['owned-1','owned-2']);
 assert.deepEqual(result.retainedAtShutdown,['owned-1','owned-2'],'both unacknowledged contexts remain owned for shutdown');
 const cleanup=result.captures.filter(x=>x[0].endsWith('.cleanup.md'));assert.equal(cleanup.length,2);
 for(const url of result.urls)assert.ok(cleanup.some(x=>x[1].includes('Requested PR: '+url)));
 assert.equal(result.captures.filter(x=>!x[0].endsWith('.cleanup.md')).length,2,'cleanup never overwrites completed captures');
 assert.ok(result.errors.some(x=>x.includes('2 wave-owned context close(s) unconfirmed')));
});
test('original review error and exit code survive two cleanup failures, with separate evidence for each close',async()=>{
 const original=Object.assign(Error('original review failure sentinel'),{exitCode:1});
 const result=await parallelFixture({count:2,rejectClose:'all',reviewError:original});
 assert.deepEqual(result.exits,[1],'cleanup default2 must not mask the active review error code');
 assert.equal(result.submissions.length,0);assert.equal(result.receipts.length,0);
 assert.deepEqual(result.events.filter(x=>x.kind==='close-rejected').map(x=>x.id),['owned-1','owned-2']);
 assert.equal(result.captures.filter(x=>x[0].endsWith('.cleanup.md')).length,2);assert.deepEqual(result.retainedAtShutdown,['owned-1','owned-2']);
 assert.equal(result.errors.filter(x=>x.includes('wave cleanup unconfirmed')).length,2);
 assert.ok(result.errors.some(x=>x==='Error: original review failure sentinel'),'original error is reported separately');
 assert.ok(!result.errors.some(x=>x.includes('AggregateError')),'cleanup aggregate cannot replace the active review error');
});
