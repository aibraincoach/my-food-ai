import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import vm from 'node:vm';import ts from 'typescript';import{NextRequest,NextResponse}from'next/server.js';
import * as navigation from '../src/lib/sharing/attribution-navigation.ts';
import*as core from'../src/lib/sharing/attribution.ts';import*as cancellation from'../src/lib/cancellation.ts';
const viewer='15580000-0000-4000-8000-000000000001',other='15580000-0000-4000-8000-000000000002',secret='AbCdEfGhJkMnPqRsTuVwXy',hash='a'.repeat(64);
const compiled=new Map();function load(file,deps){const exports={};let code=compiled.get(file);if(!code){code=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;compiled.set(file,code);}vm.runInNewContext(code,{exports,process:{env:{}},crypto:globalThis.crypto,TextEncoder,btoa,URL,Response,require:n=>{assert.ok(n in deps,'Unexpected dependency '+n);return deps[n]}});return exports;}
function landing(attribution=core){
 return load('src/lib/sharing/attribution-landing.ts',{
  'next/server':{NextResponse},'./attribution-navigation':navigation,'./attribution':attribution,
 });
}
function nodeLanding({user=null,outcome='captured',calls=[],applied=[],applyError=false}={}){
 return load('src/app/api/share-attribution/land/route.ts',{
  'next/server':{NextResponse},
  '@supabase/ssr':{createServerClient:()=>({auth:{getUser:async()=>({data:{user},error:null})}})},
  '@/lib/auth/session-cookies':{sessionCookieBridge:()=>({apply:response=>{applied.push(true);if(applyError)throw Error('cookie write');return response;},cookies:{}})},
  '@/lib/cancellation':cancellation,'@/lib/supabase/cancellable-fetch':{},
  '@/lib/sharing/attribution-navigation':navigation,'@/lib/sharing/attribution':core,
  '@/lib/sharing/attribution-server':{captureAttribution:async(id,digest)=>{
   calls.push([id,digest]);if(outcome==='failure')throw Error('unavailable');return outcome;
  }},
 });
}
function db(result,error=null){const calls=[];return{calls,rpc(name,args){calls.push({name,args});return{abortSignal:async signal=>{calls.at(-1).signal=signal;return{data:result,error}}}}};}
function server(store){return load('src/lib/sharing/attribution-server.ts',{'server-only':{},'@/lib/cancellation':cancellation,'@/lib/supabase/admin':{createAdminClient:()=>store},'@/lib/posts/items':{isUuid:value=>typeof value==='string'&&/^[a-f0-9]{8}-[a-f0-9-]{27}$/.test(value)},'./attribution':core});}
for(const path of ['/m/AbCd2345','/s/'+secret,'/people/'+encodeURIComponent('田中 food')])test('valid-shaped known/unknown/expired tags have identical landing transport classes '+path,async()=>{const subject=landing(),seen=[];for(const token of ['A'.repeat(22),'B'.repeat(22),'C'.repeat(22)]){const response=await subject.attributionLanding(new NextRequest('https://noexcusesfoodapp.tech'+path+'?keep=1&s='+token));assert.equal(response.status,307);const location=new URL(response.headers.get('location'));assert.equal(location.origin,'https://noexcusesfoodapp.tech');assert.equal(location.searchParams.has('s'),false);assert.equal(location.searchParams.get('keep'),'1');assert.equal(await response.text(),'');const cookie=response.cookies.get(core.SHARE_ATTRIBUTION_COOKIE);assert.ok(cookie);assert.equal(cookie.httpOnly,true);assert.equal(cookie.secure,true);assert.equal(cookie.sameSite,'lax');assert.equal(cookie.maxAge,2592000);assert.equal(cookie.path,'/');assert.ok(!cookie.value.includes(token));assert.ok(!cookie.value.includes(viewer));const pending=core.parseAttributionCookie(cookie.value);assert.equal(pending.hash,await core.attributionHash(token));assert.equal(pending.privateHash,path.startsWith('/s/')?await core.attributionHash(secret):null);seen.push({status:response.status,location:location.href,headers:[...response.headers.keys()],attrs:{httpOnly:cookie.httpOnly,secure:cookie.secure,sameSite:cookie.sameSite,maxAge:cookie.maxAge,path:cookie.path},size:cookie.value.length});}assert.deepEqual(seen[0],seen[1]);assert.deepEqual(seen[1],seen[2]);});
test('malformed/duplicate tags strip silently; unrelated paths and no-tag requests are untouched',async()=>{const subject=landing();for(const query of ['s=bad','s='+ 'A'.repeat(22)+'&s='+ 'B'.repeat(22)]){const response=await subject.attributionLanding(new NextRequest('https://local/m/AbCd2345?'+query));assert.equal(response.status,307);assert.equal(response.cookies.get(core.SHARE_ATTRIBUTION_COOKIE),undefined);assert.equal(new URL(response.headers.get('location')).search,'');}for(const path of ['/m/AbCd2345','/admin?s='+ 'A'.repeat(22)])assert.equal(await subject.attributionLanding(new NextRequest('https://local'+path)),null);});
test('issuance sends only a fresh digest and verified sharer/target metadata to SQL',async()=>{const store=db('issued'),lib=server(store),signal=new AbortController().signal,result=await lib.issueAttributionToken(viewer,{kind:'meal',id:other,private:true},signal,store);assert.equal(result.status,'issued');assert.equal(store.calls.length,1);assert.equal(store.calls[0].args.p_sharer,viewer);assert.equal(store.calls[0].args.p_hash,await core.attributionHash(result.token));assert.equal(JSON.stringify(store.calls).includes(result.token),false);assert.equal(store.calls[0].signal,signal);});
test('capture accepts only one bounded digest pair and forwards private possession proof without raw key',async()=>{const store=db('captured'),lib=server(store),signal=new AbortController().signal,privateHash=await core.attributionHash(secret);assert.equal(await lib.captureAttribution(viewer,hash+'.'+privateHash,signal,store),'captured');assert.deepEqual(JSON.parse(JSON.stringify(store.calls[0].args)),{p_viewer:viewer,p_hash:hash,p_private_hash:privateHash});for(const bad of [null,'bad',hash+'.bad',hash+'.'+privateHash+'.'+privateHash,'a'.repeat(1000)]){const before=store.calls.length;assert.equal(await lib.captureAttribution(viewer,bad,signal,store),'ignored');assert.equal(store.calls.length,before);}assert.equal(JSON.stringify(store.calls).includes(secret),false);});
test('capture and issuance cannot start after cancellation',async()=>{const store=db('issued'),lib=server(store),controller=new AbortController();controller.abort();await assert.rejects(()=>lib.issueAttributionToken(viewer,{kind:'meal',id:other,private:false},controller.signal,store));await assert.rejects(()=>lib.captureAttribution(viewer,hash,controller.signal,store));assert.equal(store.calls.length,0);});
test('visible-sharer helper returns only the allowed DTO, propagates signal and refuses unknown reads',async()=>{const store=db({id:other,handle:'visible',avatar_url:null,shared_link:true,token_hash:hash,private_canary:secret}),lib=server(store),controller=new AbortController(),result=await lib.readAttributedSharer(viewer,controller.signal);assert.deepEqual(JSON.parse(JSON.stringify(result)),{id:other,handle:'visible',avatar_url:null,shared_link:true});assert.equal(store.calls[0].args.p_viewer,viewer);assert.equal(store.calls[0].signal.aborted,false);const unavailable=server(db(null,{message:'PRIVATE'}));await assert.rejects(()=>unavailable.readAttributedSharer(viewer),e=>e.message==='Shared suggestion could not be read');assert.equal(await server(db(null)).readAttributedSharer(viewer),null);});
for(const outcome of ['captured','already','ignored','pending','transport'])test('Auth cookie lifecycle preserves first-attribution semantics: '+outcome,async()=>{const writes=[],calls=[],jar={get:()=>({value:hash}),set:(...args)=>writes.push(args)},exports=load('src/lib/sharing/attribution-auth.ts',{'server-only':{},'next/headers':{cookies:async()=>jar},'@/lib/cancellation':cancellation,'./attribution':core,'./attribution-server':{captureAttribution:async(id,value,signal)=>{calls.push({id,value,signal});if(outcome==='transport')throw Error(secret);return outcome;}}});await exports.captureAuthAttribution(viewer);assert.equal(calls[0].id,viewer);assert.equal(calls[0].value,hash);assert.equal(writes.length,['pending','transport'].includes(outcome)?0:1);if(writes.length){assert.equal(writes[0][1],'');assert.equal(writes[0][2].maxAge,0);assert.equal(writes[0][2].secure,true);assert.equal(writes[0][2].httpOnly,true);}});

test('landing hashing failure still strips the tag without raw error or content failure',async()=>{const response=await landing({...core,attributionHash:async()=>{throw Error('PRIVATE')}}).attributionLanding(new NextRequest('https://local/m/AbCd2345?s='+'A'.repeat(22)));assert.equal(response.status,307);assert.equal(new URL(response.headers.get('location')).search,'');assert.equal(response.cookies.get(core.SHARE_ATTRIBUTION_COOKIE),undefined);assert.equal(await response.text(),'');});

const tagged='https://local/m/AbCd2345?s='+'A'.repeat(22);
const active={'sec-fetch-mode':'navigate','sec-fetch-dest':'document','sec-fetch-site':'cross-site','sec-fetch-user':'?1'};
const session='sb-test-auth-token.0=session';
const nodeUrl='https://local/api/share-attribution/land?to=%2Fm%2FAbCd2345';
const pendingCookie=core.SHARE_ATTRIBUTION_COOKIE+'='+hash;
test('Edge routes signed-in activation through the Node capture and carries only pending attribution',async()=>{
 const response=await landing().attributionLanding(new NextRequest(tagged,{headers:{...active,cookie:session}}));
 assert.equal(response.status,307);
 assert.equal(response.headers.get('location'),nodeUrl);
 assert.equal(response.cookies.get(core.SHARE_ATTRIBUTION_COOKIE).value,await core.attributionHash('A'.repeat(22)));
});
test('Node capture checks the verified user, clears terminal attribution, and continues to the clean address',async()=>{
 const calls=[],applied=[];
 const response=await nodeLanding({user:{id:viewer},calls,applied}).GET(
  new NextRequest(nodeUrl,{headers:{...active,cookie:session+'; '+pendingCookie}}));
 assert.equal(response.status,303);
 assert.equal(response.headers.get('location'),'https://local/m/AbCd2345');
 assert.deepEqual(calls,[[viewer,hash]]);
 assert.deepEqual(applied,[true]);
 assert.equal(response.cookies.get(core.SHARE_ATTRIBUTION_COOKIE).maxAge,0);
});
test('capture transport, pending and anonymous outcomes preserve pending attribution and the clean redirect',async()=>{
 for(const fixture of [{user:{id:viewer},outcome:'failure'},{user:{id:viewer},outcome:'pending',applyError:true},{user:{id:viewer,is_anonymous:true}},{user:null}]){
  const calls=[],applied=[];
  const response=await nodeLanding({...fixture,calls,applied}).GET(
   new NextRequest(nodeUrl,{headers:{...active,cookie:session+'; '+pendingCookie}}));
  assert.equal(response.status,303);
  assert.equal(response.headers.get('location'),'https://local/m/AbCd2345');
  assert.equal(response.cookies.get(core.SHARE_ATTRIBUTION_COOKIE),undefined);
  assert.equal(calls.length,fixture.outcome?1:0);
  assert.deepEqual(applied,[true]);
 }
});
test('embedded and prefetched requests skip capture and set no attribution',async()=>{
 for(const headers of [{'sec-fetch-dest':'iframe'},{'sec-fetch-mode':'no-cors'},{'sec-purpose':'prefetch'},{purpose:'prefetch'},{'next-router-prefetch':'1'}]){
  const response=await landing().attributionLanding(new NextRequest(tagged,{headers:{...active,cookie:session,...headers}}));
  assert.equal(response.status,307);
  assert.equal(response.headers.get('location'),'https://local/m/AbCd2345');
  assert.equal(response.cookies.get(core.SHARE_ATTRIBUTION_COOKIE),undefined);
 }
});
test('unactivated, unsigned and missing metadata requests continue without the immediate capture hop',async()=>{
 for(const headers of [{...active,cookie:'lang=en'},{cookie:session,'sec-fetch-site':'cross-site'},{cookie:session}]){
  const response=await landing().attributionLanding(new NextRequest(tagged,{headers}));
  assert.equal(response.status,307);
  assert.equal(response.headers.get('location'),'https://local/m/AbCd2345');
  assert.equal(response.cookies.get(core.SHARE_ATTRIBUTION_COOKIE)?.value,await core.attributionHash('A'.repeat(22)));
 }
});
test('Node capture refuses external, unrelated and still-tagged destinations before auth',async()=>{
 const calls=[],applied=[],fixture=nodeLanding({user:{id:viewer},calls,applied});
 for(const to of ['//','//[::','//other.example/m/AbCd2345','/admin','/m/AbCd2345?s=bad']){
  const response=await fixture.GET(new NextRequest('https://local/api/share-attribution/land?to='+encodeURIComponent(to),{headers:{...active,cookie:pendingCookie}}));
  assert.equal(response.status,400);
 }
 const inactive=await fixture.GET(new NextRequest(nodeUrl,{headers:{cookie:pendingCookie}}));
 assert.equal(inactive.status,303);
 assert.deepEqual(calls,[]);
 assert.deepEqual(applied,[]);
});
test('a target too long for the capture hop goes straight to the clean address, never a dead-end 400 (Perplexity 39043a22)',async()=>{
 const max=core.ATTRIBUTION_TARGET_MAX;assert.equal(max,2048);
 const target=n=>'/m/AbCd2345?q='+'x'.repeat(n-'/m/AbCd2345?q='.length);
 for(const [to,hops] of [[target(max),true],[target(max+1),false]]){
  const response=await landing().attributionLanding(new NextRequest('https://local'+to+'&s='+'A'.repeat(22),{headers:{...active,cookie:session}}));
  assert.equal(response.status,307);
  const location=new URL(response.headers.get('location'));
  if(hops){
   assert.equal(location.pathname,'/api/share-attribution/land');assert.equal(location.searchParams.get('to'),to);
   const hop=await nodeLanding().GET(new NextRequest(location.href,{headers:{...active,cookie:session}}));
   assert.equal(hop.status,303,'the route accepts every target the Edge sends it');
  }else assert.equal(location.pathname+location.search,to,'too long: clean address, no hop');
  assert.equal(response.cookies.get(core.SHARE_ATTRIBUTION_COOKIE).value,await core.attributionHash('A'.repeat(22)),'pending attribution kept for the auth flow');
 }
});
