import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import vm from 'node:vm';import ts from 'typescript';import {createRequire}from'node:module';import {dirname}from'node:path';import {NextRequest,NextResponse}from'next/server.js';
import *as core from '../src/lib/sharing/attribution.ts';import *as cancellation from '../src/lib/cancellation.ts';
const compile=p=>ts.transpileModule(fs.readFileSync(p,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const code=compile('src/app/m/[code]/route.ts'),landingCode=compile('src/lib/sharing/attribution-landing.ts');
function subject({result=null,error=null,onLanding=null}={}){
 let connected=false;const calls=[],exports={},landing={};
 const stats=[];
 const run=(body,out,deps)=>vm.runInNewContext(body,{exports:out,URL,Response,crypto:globalThis.crypto,TextEncoder,btoa,require:name=>{assert.ok(name in deps,'Unexpected dependency '+name);return deps[name];}});
 run(landingCode,landing,{'server-only':{},'next/server':{NextResponse},'./attribution':core});
 run(code,exports,{'@/lib/social/meal-statistics':{mealStatisticsViewer:async()=>null,recordServedMeals:(ids,viewer,kind)=>stats.push({ids:Array.from(ids),kind})},'next/server':{NextRequest,connection:async()=>{await Promise.resolve();connected=true;calls.push('connection');}},'@/lib/cancellation':cancellation,'@/lib/sharing/attribution-landing':{attributionLanding:async request=>{onLanding?.(request);return landing.attributionLanding(request);}},'@/lib/supabase/server':{createClient:async signal=>{assert.ok(connected);calls.push('client');assert.ok(signal);return{rpc:async(name,args)=>{calls.push({name,args});return{data:result,error};}};}}});
 return{calls,stats,getRequest:(request,shareCode='AbCd2345')=>exports.GET(request,{params:Promise.resolve({code:shareCode})}),async get(path,shareCode='AbCd2345'){
  const request=new Proxy(new Request('https://noexcusesfoodapp.tech'+path),{get(target,key){if(key==='url'){assert.ok(connected,'Synchronous request.url requires awaited connection() under cacheComponents');calls.push('request.url');}return Reflect.get(target,key,target);}});
  return exports.GET(request,{params:Promise.resolve({code:shareCode})});
 }};
}
test('actual m tagged handler awaits request boundary then strips tag/cookies without any lookup',async()=>{
 const s=subject(),token='A'.repeat(22),r=await s.get('/m/AbCd2345?s='+token);
 assert.equal(r.status,307);assert.equal(r.headers.get('location'),'https://noexcusesfoodapp.tech/m/AbCd2345');assert.equal(s.calls[0],'connection');assert.equal(s.calls.includes('client'),false);
 const pending=r.cookies.get(core.SHARE_ATTRIBUTION_COOKIE);assert.equal(pending.value,await core.attributionHash(token));assert.equal(pending.secure,true);assert.equal(pending.httpOnly,true);assert.equal(pending.sameSite,'lax');assert.equal(pending.path,'/');assert.equal(await r.text(),'');
});
for(const query of ['s=bad','s='+ 'A'.repeat(22)+'&s='+ 'B'.repeat(22)])test('actual m malformed/duplicate optional tag strips without capture cookie: '+(query==='s=bad'?'malformed':'duplicate'),async()=>{const s=subject(),r=await s.get('/m/AbCd2345?'+query);assert.equal(r.status,307);assert.equal(r.headers.get('location'),'https://noexcusesfoodapp.tech/m/AbCd2345');assert.equal(r.cookies.get(core.SHARE_ATTRIBUTION_COOKIE),undefined);assert.equal(s.calls.includes('client'),false);});
test('actual untagged m handler still resolves only the exact code to existing social destination',async()=>{const id='15580000-0000-4000-8000-000000000001',s=subject({result:id}),r=await s.get('/m/AbCd2345');assert.equal(r.status,307);assert.equal(r.headers.get('location'),'/social/'+id);assert.deepEqual(JSON.parse(JSON.stringify(s.calls.find(x=>typeof x==='object'))),{name:'resolve_meal_share',args:{p_code:'AbCd2345'}});assert.equal(r.headers.get('cache-control'),'private, no-store');assert.deepEqual(s.stats,[{ids:[id],kind:'link-open'}]);});
test('actual m invalid/unknown/error contracts retain404/404/503 without raw failure',async()=>{const invalid=subject();assert.equal((await invalid.get('/m/bad','bad')).status,404);assert.equal(invalid.calls.includes('client'),false);assert.equal((await subject().get('/m/AbCd2345')).status,404);const failed=await subject({error:{message:'PRIVATE'}}).get('/m/AbCd2345');assert.equal(failed.status,503);assert.equal((await failed.text()).includes('PRIVATE'),false);});

// Execute the INSTALLED Next proxy implementation, not an imitation. No files
// in node_modules are edited: expose its internal function in an isolated CJS load.
function frameworkProxy(request){
 const require=createRequire(import.meta.url),file=require.resolve('next/dist/server/route-modules/app-route/module.js');
 const exports={},cjsModule={exports};
 const factory=vm.runInThisContext('(function(exports,require,module,__filename,__dirname){'+fs.readFileSync(file,'utf8')+'\n;exports.testProxyNextRequest=proxyNextRequest;})',{filename:file});
 factory(exports,createRequire(file),cjsModule,file,dirname(file));
 return cjsModule.exports.testProxyNextRequest(request,{route:'/m/[code]',dynamicShouldError:false});
}
test('actual installed Next Request proxy survives m tagged GET without copying Undici private Request state',async()=>{
 const url='https://noexcusesfoodapp.tech/m/AbCd2345?s='+ 'A'.repeat(22),request=frameworkProxy(new NextRequest(url,{headers:{'x-test-header':'preserved'}}));
 if(String(Request).includes('#state'))assert.throws(()=>new NextRequest(request),/private member #state/,'Historical constructor must reproduce private-state failure on Undici7');
 const calls=[],exports={},realLanding={};vm.runInNewContext(landingCode,{exports:realLanding,crypto:globalThis.crypto,TextEncoder,btoa,URL,require:name=>{const deps={'server-only':{},'next/server':{NextResponse},'./attribution':core};assert.ok(name in deps,'Unexpected dependency '+name);return deps[name];}});const deps={'@/lib/social/meal-statistics':{recordServedMeals(){throw Error('Tagged redirect must not count before resolution');}},'next/server':{NextRequest,connection:async()=>{}},'@/lib/cancellation':cancellation,'@/lib/supabase/server':{createClient:()=>{throw Error('Tagged request must not query content');}},'@/lib/sharing/attribution-landing':{attributionLanding:async forwarded=>{calls.push(forwarded);assert.equal(forwarded.url,url);assert.equal(forwarded.method,'GET');assert.equal(forwarded.headers.get('x-test-header'),'preserved');assert.equal(forwarded.signal.aborted,false);return realLanding.attributionLanding(forwarded);}}};
 vm.runInNewContext(code,{exports,URL,Response,require:name=>{assert.ok(name in deps,'Unexpected dependency '+name);return deps[name];}});
 const r=await exports.GET(request,{params:Promise.resolve({code:'AbCd2345'})});assert.equal(r.status,307);assert.equal(r.headers.get('location'),'https://noexcusesfoodapp.tech/m/AbCd2345');assert.equal(calls.length,1);assert.equal(r.cookies.get(core.SHARE_ATTRIBUTION_COOKIE).value,await core.attributionHash('A'.repeat(22)));
});

test('actual framework-proxied HEAD retains method, headers and cancelled signal without attribution cookie',async()=>{
 const abort=new AbortController();abort.abort();let observed=false;
 const s=subject({result:'15580000-0000-4000-8000-000000000001',onLanding:r=>{observed=true;assert.equal(r.method,'HEAD');assert.equal(r.headers.get('x-test-header'),'head');assert.equal(r.signal.aborted,true);}});
 const request=frameworkProxy(new NextRequest('https://noexcusesfoodapp.tech/m/AbCd2345?s='+ 'A'.repeat(22),{method:'HEAD',headers:{'x-test-header':'head'},signal:abort.signal}));
 const r=await s.getRequest(request);assert.ok(observed);assert.equal(r.status,307);assert.equal(r.headers.get('location'),'/social/15580000-0000-4000-8000-000000000001');assert.equal(r.headers.get('set-cookie'),null);assert.deepEqual(s.stats,[]);
});
