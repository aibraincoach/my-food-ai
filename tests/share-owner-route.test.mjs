import * as shareDiagnostics from '../src/lib/sharing/diagnostics.ts';
import * as cancellationModule from '../src/lib/cancellation.ts';
import test from'node:test';import assert from'node:assert/strict';import vm from'node:vm';import ts from'typescript';import{readFileSync}from'node:fs';import{webcrypto,randomBytes}from'node:crypto';
const postId='11111111-1111-4111-8111-111111111111',ownerId='22222222-2222-4222-8222-222222222222',origin='https://noexcusesfoodapp.tech',secret='A'.repeat(22);
function compiled(path){return ts.transpileModule(readFileSync(new URL(path,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;}
async function fixture({user=ownerId,owns=true,enabled=true,wrongCipher=false,wrongHash=false,writeResult=true,environment={}}={}){
 const events=[],calls=[],env={NODE_ENV:'production',...environment,SUPABASE_SECRET_KEY:randomBytes(32).toString('base64url')},crypt={},cap={};
 const globals={crypto:webcrypto,TextEncoder,TextDecoder,Uint8Array,btoa,atob,process:{env}};
 vm.runInNewContext(compiled('../src/lib/sharing/link-crypto.ts'),{...globals,exports:crypt,require(name){if(name==='./diagnostics')return shareDiagnostics;if(name==='@/lib/cancellation')return cancellationModule;if(name==='server-only')return{};throw Error(name);}});
 vm.runInNewContext(compiled('../src/lib/sharing/capability.ts'),{...globals,exports:cap,require(name){if(name==='./diagnostics')return shareDiagnostics;if(name==='@/lib/cancellation')return cancellationModule;if(name==='server-only')return{};if(name==='./link-crypto')return crypt;throw Error(name);}});
 const cipher=await crypt.encryptShareSecret(wrongCipher?'another-post':postId,secret),sha=await cap.shareSecretHash(secret);
 const query={select(){return this},eq(){return this},is(){return this},async maybeSingle(){events.push('ownership');return{data:owns?{id:postId,user_id:ownerId}:null,error:null};}};
 const db={auth:{async getUser(){events.push('verified-user');return{data:{user:user?{id:user}:null},error:null};}},from(name){assert.equal(name,'posts');return query;}};
 const admin={async rpc(name,args){events.push(name);calls.push({name,args});if(name==='owner_meal_link_cipher')return{data:{enabled,show_name:false,ciphertext:cipher.ciphertext,key_version:cipher.keyVersion,sha256:wrongHash?'0'.repeat(64):sha},error:null};return{data:writeResult,error:null};}};
 const trusted={};vm.runInNewContext(compiled('../src/lib/auth/redirect-origin.ts'),{exports:trusted,URL,process:{env},require(name){if(name==='./diagnostics')return shareDiagnostics;if(name==='@/lib/cancellation')return cancellationModule;if(name==='@/lib/brand')return{SITE_URL:origin};throw Error(name);}});
 const route={};vm.runInNewContext(compiled('../src/app/api/social/[id]/link/route.ts'),{exports:route,Request,Response,URL,AbortSignal,require(name){if(name==='./diagnostics')return shareDiagnostics;if(name==='@/lib/cancellation')return cancellationModule;if(name==='@/lib/auth/redirect-origin')return trusted;if(name==='@/lib/supabase/server')return{createClient:async()=>db};if(name==='@/lib/supabase/admin')return{createAdminClient(){events.push('service-client');return admin;}};if(name==='@/lib/posts/items')return{isUuid:value=>/^[a-f0-9-]{36}$/.test(value)};if(name==='@/lib/sharing/capability')return cap;if(name==='@/lib/sharing/link-crypto')return crypt;throw Error(name);}});
 function request(method='GET',body,headers={}){return new Request(origin+'/api/social/'+postId+'/link',{method,headers:{...(method!=='GET'?{Origin:origin,'Content-Type':'application/json'}:{}),...headers},...(body?{body:JSON.stringify(body)}:{})});}
 return{route,events,calls,cipher,sha,crypt,cap,request,params:{params:Promise.resolve({id:postId})}};
}
test('owner re-copy checks verified session and RLS ownership before cipher/service access; response contains only plaintext and flags',async()=>{const f=await fixture(),r=await f.route.GET(f.request(),f.params),body=await r.text();assert.equal(r.status,200);assert.deepEqual(f.events,['verified-user','ownership','service-client','owner_meal_link_cipher']);assert.deepEqual(JSON.parse(body),{enabled:true,secret,showName:false});assert.doesNotMatch(body,/ciphertext|key_version|sha256|user_id/);assert.equal(body.includes(f.cipher.ciphertext),false);assert.match(r.headers.get('cache-control'),/private.*no-store/);assert.equal(r.headers.get('referrer-policy'),'no-referrer');});
for(const mode of ['anonymous','stranger'])test(`${mode} cannot reach the cipher or service client`,async()=>{const f=await fixture({user:mode==='anonymous'?null:'stranger',owns:false}),r=await f.route.GET(f.request(),f.params);assert.equal(r.status,404);assert.equal(f.events.includes('service-client'),false);assert.equal(f.calls.length,0);assert.equal(await r.text(),'');});
test('cross-site GET and forged-Origin mutations stop before Auth or any service read',async()=>{const f=await fixture();assert.equal((await f.route.GET(f.request('GET',undefined,{'Sec-Fetch-Site':'cross-site'}),f.params)).status,404);assert.equal((await f.route.POST(f.request('POST',{showName:true},{Origin:'https://evil.invalid'}),f.params)).status,404);assert.deepEqual(f.events,[]);});
test('replace derives the owner id from the session, encrypts the generated secret and never serializes the cipher',async()=>{const f=await fixture(),r=await f.route.POST(f.request('POST',{showName:true,p_user_id:'attacker'}),f.params),data=await r.json(),call=f.calls.find(c=>c.name==='replace_meal_share_link');assert.equal(r.status,200);assert.match(data.secret,/^[A-Za-z0-9]{22}$/);assert.equal(call.args.p_user_id,ownerId);assert.equal(await f.crypt.decryptShareSecret(postId,call.args.p_ciphertext,call.args.p_key_version),data.secret);assert.equal(call.args.p_sha256,await f.cap.shareSecretHash(data.secret));assert.deepEqual(Object.keys(data).sort(),['enabled','secret','showName']);});
for(const enabled of [false,true])test(`PATCH enabled=${enabled} returns flags without a new secret`,async()=>{const f=await fixture(),r=await f.route.PATCH(f.request('PATCH',{enabled,showName:false,p_user_id:'attacker'}),f.params);assert.equal(r.status,200);assert.deepEqual(await r.json(),{enabled,showName:false});assert.equal(f.calls[0].args.p_user_id,ownerId);});
for(const failure of ['wrongCipher','wrongHash'])test(`tampered owner re-copy fails closed without exposing detail: ${failure}`,async()=>{const f=await fixture({[failure]:true}),r=await f.route.GET(f.request(),f.params);assert.equal(r.status,503);assert.equal(await r.text(),'');});
test('ended link does not decrypt or return a secret, and failed SQL ownership refuses replace',async()=>{const ended=await fixture({enabled:false,wrongCipher:true});assert.deepEqual(await(await ended.route.GET(ended.request(),ended.params)).json(),{enabled:false,secret:null,showName:false});const refused=await fixture({writeResult:false});assert.equal((await refused.route.POST(refused.request('POST',{showName:true}),refused.params)).status,404);});

for(const trustedOrigin of ['https://noexcusesfoodapp.tech','https://my-food-ai-ten.vercel.app'])test(`owner mutations trust the shared app list on ${trustedOrigin} despite an internal request URL`,async()=>{
 const f=await fixture();
 for(const method of ['POST','PATCH']){
  const request=new Request('http://internal-server.invalid:3000/api/social/'+postId+'/link',{method,headers:{Origin:trustedOrigin,'Content-Type':'application/json'},body:JSON.stringify(method==='POST'?{showName:false}:{enabled:false,showName:false})});
  assert.equal((await f.route[method](request,f.params)).status,200);
 }
 assert.ok(f.events.includes('verified-user'));assert.ok(f.events.includes('ownership'));assert.ok(f.events.includes('replace_meal_share_link'));assert.ok(f.events.includes('configure_meal_share_link'));
});
test('only the configured preview origin is trusted, independently of an internal request host',async()=>{
 const f=await fixture({environment:{VERCEL_ENV:'preview',VERCEL_URL:'reviewed-sharing-preview.vercel.app'}});
 for(const [value,status]of [['https://reviewed-sharing-preview.vercel.app',200],['https://another-preview.vercel.app',404]]){
  f.events.length=0;const request=new Request('http://internal.invalid/api/social/'+postId+'/link',{method:'POST',headers:{Origin:value,'Content-Type':'application/json'},body:JSON.stringify({showName:false})});assert.equal((await f.route.POST(request,f.params)).status,status);if(status===404)assert.deepEqual(f.events,[]);
 }
});
for(const value of ['https://evil.invalid','https://noexcusesfoodapp.tech.evil.invalid','https://my-food-ai-ten.vercel.app.evil.invalid','https://another.vercel.app','https://noexcusesfoodapp.tech:444','http://noexcusesfoodapp.tech','https://user@noexcusesfoodapp.tech','https://noexcusesfoodapp.tech/path','null'])test(`untrusted Origin ${value} stops before Auth despite forged host headers`,async()=>{
 const f=await fixture();let forgedHost='evil.invalid';try{forgedHost=new URL(value).host;}catch{}const request=f.request('POST',{showName:false},{Origin:value,Host:forgedHost,'X-Forwarded-Host':forgedHost});assert.equal((await f.route.POST(request,f.params)).status,404);assert.deepEqual(f.events,[]);
});
for(const method of ['POST','PATCH'])test(`${method} without Origin stops before Auth`,async()=>{
 const f=await fixture();const request=new Request(origin+'/api/social/'+postId+'/link',{method,headers:{'Content-Type':'application/json'},body:JSON.stringify(method==='POST'?{showName:false}:{enabled:false,showName:false})});assert.equal((await f.route[method](request,f.params)).status,404);assert.deepEqual(f.events,[]);
});
test('cross-site metadata rejects even a trusted Origin before Auth',async()=>{
 const f=await fixture();assert.equal((await f.route.POST(f.request('POST',{showName:false},{Origin:origin,'Sec-Fetch-Site':'cross-site'}),f.params)).status,404);assert.deepEqual(f.events,[]);
});
