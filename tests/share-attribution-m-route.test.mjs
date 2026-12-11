import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import vm from 'node:vm';import ts from 'typescript';import {NextRequest,NextResponse}from'next/server.js';
import *as core from '../src/lib/sharing/attribution.ts';import *as cancellation from '../src/lib/cancellation.ts';
const compile=p=>ts.transpileModule(fs.readFileSync(p,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const code=compile('src/app/m/[code]/route.ts'),landingCode=compile('src/lib/sharing/attribution-landing.ts');
function subject({result=null,error=null}={}){
 let connected=false;const calls=[],exports={},landing={};
 const run=(body,out,deps)=>vm.runInNewContext(body,{exports:out,URL,Response,crypto:globalThis.crypto,TextEncoder,btoa,require:name=>{assert.ok(name in deps,'Unexpected dependency '+name);return deps[name];}});
 run(landingCode,landing,{'server-only':{},'next/server':{NextResponse},'./attribution':core});
 run(code,exports,{'next/server':{NextRequest,connection:async()=>{await Promise.resolve();connected=true;calls.push('connection');}},'@/lib/cancellation':cancellation,'@/lib/sharing/attribution-landing':landing,'@/lib/supabase/server':{createClient:async signal=>{assert.ok(connected);calls.push('client');assert.ok(signal);return{rpc:async(name,args)=>{calls.push({name,args});return{data:result,error};}};}}});
 return{calls,async get(path,shareCode='AbCd2345'){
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
test('actual untagged m handler still resolves only the exact code to existing social destination',async()=>{const id='15580000-0000-4000-8000-000000000001',s=subject({result:id}),r=await s.get('/m/AbCd2345');assert.equal(r.status,307);assert.equal(r.headers.get('location'),'/social/'+id);assert.deepEqual(JSON.parse(JSON.stringify(s.calls.find(x=>typeof x==='object'))),{name:'resolve_meal_share',args:{p_code:'AbCd2345'}});assert.equal(r.headers.get('cache-control'),'private, no-store');});
test('actual m invalid/unknown/error contracts retain404/404/503 without raw failure',async()=>{const invalid=subject();assert.equal((await invalid.get('/m/bad','bad')).status,404);assert.equal(invalid.calls.includes('client'),false);assert.equal((await subject().get('/m/AbCd2345')).status,404);const failed=await subject({error:{message:'PRIVATE'}}).get('/m/AbCd2345');assert.equal(failed.status,503);assert.equal((await failed.text()).includes('PRIVATE'),false);});
