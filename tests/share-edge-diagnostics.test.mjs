import test from 'node:test';
import assert from 'node:assert/strict';
import {sharingGraph,fixtureSecret} from './fixtures/share-edge-graph.mjs';
const plain=value=>JSON.parse(JSON.stringify(value));
const safeSteps=new Set(['read_link','admin_client','secret_digest','lookup_keys','key','rpc','dto_validation']);
const safeClasses=new Set(['ReadError','AdminClientError','SecretDigestError','LookupKeyError','KeyDerivationError','AddressHashError','RpcError','InvalidDto','not_configured','no_ip']);
function fixedLogs(f){for(const args of plain(f.logs)){assert.equal(args.length,1);assert.deepEqual(Object.keys(args[0]).sort(),['error','share_read']);assert.ok(safeSteps.has(args[0].share_read));assert.ok(safeClasses.has(args[0].error));}assert.doesNotMatch(JSON.stringify(f.logs),/PRIVATE|203\.0\.113|2001:db8|ciphertext|synthetic-fixed|AbCdEf|stack|message|cause|\/s\//);}
for(const runtime of ['Node','Edge']){
 for(const [name,headers]of [['trusted',{'x-vercel-forwarded-for':'203.0.113.9'}],['real-ip',{'x-real-ip':'203.0.113.9'}],['first-XFF',{'x-forwarded-for':'203.0.113.9, 10.0.0.1'}],['none',{}]])test(`${runtime} full real middleware/SDK/HKDF path ${name} returns200`,async()=>{
  const f=sharingGraph({runtime});try{const response=await f.run(f.request(headers));assert.equal(response.status,200);assert.equal(f.calls.length,1);assert.equal(f.calls[0].rpc,'read_limited_meal_share');assert.match(f.calls[0].body.p_address_sha256,/^[a-f0-9]{64}$/);assert.ok(f.calls[0].signal);assert.equal(response.headers.get('cache-control'),'private, no-store');assert.equal(f.logs.length,name==='none'?1:0);fixedLogs(f);}finally{f.dispose();}
 });
 test(`${runtime} only environment markers enable headers; spoofed Vercel marker remains unknown`,async()=>{
  const f=sharingGraph({runtime,environment:{VERCEL:undefined,VERCEL_ENV:undefined}});try{
   const request=f.request({'x-vercel-id':'PRIVATE_MARKER','x-vercel-forwarded-for':'203.0.113.9','x-real-ip':'2001:db8::9','x-forwarded-for':'203.0.113.8'});
   assert.equal((await f.run(request)).status,200);assert.equal(f.calls[0].body.p_address_sha256,await f.crypt.linkAddressHash('unknown'));assert.equal(f.logs.length,1);fixedLogs(f);
   await f.capability.linkLookupKeys(request,fixtureSecret);assert.equal(f.logs.length,1,'no_ip once per Request');
  }finally{f.dispose();}
 });
 test(`${runtime} VERCEL_ENV alone enables validated fallback; invalid first header is skipped`,async()=>{
  const f=sharingGraph({runtime,environment:{VERCEL:undefined,VERCEL_ENV:'preview'}});try{assert.equal((await f.run(f.request({'x-vercel-forwarded-for':'PRIVATE_INVALID_IP','x-real-ip':'203.0.113.9'}))).status,200);assert.equal(f.calls[0].body.p_address_sha256,await f.crypt.linkAddressHash('203.0.113.9'));assert.equal(f.logs.length,0);}finally{f.dispose();}
 });
 test(`${runtime} off-Vercel loopback remains fixed local bucket despite spoofed headers`,async()=>{
  const f=sharingGraph({runtime,environment:{VERCEL:undefined,VERCEL_ENV:undefined}});try{assert.equal((await f.run(f.request({'x-real-ip':'203.0.113.9'},'http://127.0.0.1:3000'))).status,200);assert.equal(f.calls[0].body.p_address_sha256,await f.crypt.linkAddressHash('127.0.0.1'));assert.equal(f.logs.length,0);}finally{f.dispose();}
 });
 for(const [failure,step,errorClass]of [['admin_client','admin_client','AdminClientError'],['secret_digest','secret_digest','SecretDigestError'],['key','key','KeyDerivationError'],['rpc','rpc','RpcError'],['dto_validation','dto_validation','InvalidDto']])test(`${runtime} ${failure} logs one fixed class without payloads`,async()=>{
  const f=sharingGraph({runtime,failure});try{const response=await f.run(f.request({'x-vercel-forwarded-for':'203.0.113.9'}));assert.equal(response.status,503);assert.equal(await response.text(),'The meal could not be loaded. Try again.');assert.equal(response.headers.get('cache-control'),'private, no-store');assert.equal(response.headers.get('referrer-policy'),'no-referrer');assert.deepEqual(plain(f.logs),[[{share_read:step,error:errorClass}]]);fixedLogs(f);}finally{f.dispose();}
 });
 for(const key of [undefined,'PRIVATE_SHORT'])test(`${runtime} missing/short middleware key stays503 with key:not_configured`,async()=>{
  const f=sharingGraph({runtime,environment:{SUPABASE_SECRET_KEY:key}});try{const response=await f.run(f.request({'x-real-ip':'203.0.113.9'}));assert.equal(response.status,503);assert.equal(f.calls.length,0);assert.deepEqual(plain(f.logs),[[{share_read:'key',error:'not_configured'}]]);fixedLogs(f);}finally{f.dispose();}
 });
 for(const status of [404,429])test(`${runtime} ordinary ${status} result is not a failure diagnostic`,async()=>{
  const f=sharingGraph({runtime,rpcStatus:status});try{assert.equal((await f.run(f.request({'x-real-ip':'203.0.113.9'}))).status,status);assert.equal(f.logs.length,0);}finally{f.dispose();}
 });
}
test('diagnostic helper rejects arbitrary SDK names/steps at runtime',()=>{const f=sharingGraph();try{f.diagnostics.shareDiagnostic('PRIVATE_PATH','PRIVATE_SDK_NAME');assert.deepEqual(plain(f.logs),[[{share_read:'read_link',error:'ReadError'}]]);fixedLogs(f);}finally{f.dispose();}});

test('invalid address payloads select unknown and never enter diagnostic fields',async()=>{
 const f=sharingGraph();try{assert.equal((await f.run(f.request({'x-vercel-forwarded-for':'PRIVATE_CIPHERTEXT','x-real-ip':'PRIVATE_SECRET','x-forwarded-for':'PRIVATE_ADDRESS'}))).status,200);assert.equal(f.calls[0].body.p_address_sha256,await f.crypt.linkAddressHash('unknown'));assert.deepEqual(plain(f.logs),[[{share_read:'lookup_keys',error:'no_ip'}]]);fixedLogs(f);}finally{f.dispose();}
});
