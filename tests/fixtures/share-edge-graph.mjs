import {readFileSync,existsSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {createRequire} from 'node:module';
import {webcrypto} from 'node:crypto';
import {NextRequest,NextResponse} from 'next/server.js';
const require=createRequire(import.meta.url),sdk=require('@supabase/supabase-js'),{EdgeRuntime}=require('next/dist/compiled/edge-runtime');
const source=path=>ts.transpileModule(readFileSync(new URL('../../'+path,import.meta.url),'utf8'),{fileName:path,compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
export const fixtureSecret='AbCdEfGhIjKlMnOpQrStUv';
export function sharingGraph({runtime='Edge',environment={},failure=null,rpcStatus=200}={}){
 const edge=runtime==='Edge'?new EdgeRuntime():null;
 const native=edge?edge.evaluate('({crypto,AbortController,AbortSignal,Response,Headers,ReadableStream,TextEncoder,TextDecoder,Uint8Array,DOMException,btoa,atob})'):{crypto:webcrypto,AbortController,AbortSignal,Response,Headers,ReadableStream,TextEncoder,TextDecoder,Uint8Array,DOMException,btoa,atob};
 const logs=[],calls=[],timers=new Set(),env={VERCEL:'1',NEXT_PUBLIC_SUPABASE_URL:'http://127.0.0.1:9',SUPABASE_SECRET_KEY:'synthetic-fixed-server-secret-at-least-32-bytes',...environment};
 const privateError=()=>Object.assign(Error('PRIVATE_ERROR_MESSAGE ciphertext PRIVATE_CIPHER'),{name:'PRIVATE_SDK_NAME',cause:{secret:'PRIVATE_CAUSE'}});
 const crypto={getRandomValues:native.crypto.getRandomValues.bind(native.crypto),subtle:new Proxy(native.crypto.subtle,{get(target,key){const value=Reflect.get(target,key,target);if(typeof value!=='function')return value;return (...args)=>{if((failure==='secret_digest'&&key==='digest')||(failure==='key'&&key==='deriveBits'))return Promise.reject(privateError());return value.apply(target,args);};}})};
 const fetcher=async(input,init)=>{
  const url=new URL(String(input));if(url.origin!=='http://127.0.0.1:9')throw Error('No real network permitted');
  calls.push({rpc:url.pathname.split('/').at(-1),body:JSON.parse(init.body),signal: init.signal});
  if(failure==='rpc')return new native.Response(JSON.stringify({code:'PRIVATE_RPC_CODE',message:'PRIVATE_ERROR_MESSAGE',details:'PRIVATE_CIPHER'}),{status:400,headers:{'Content-Type':'application/json'}});
  const meal={id:'10000000-0000-4000-8000-000000000001',caption:failure==='dto_validation'?null:'Synthetic meal',show_name:false,eaten_at:'2026-12-07T00:00:00Z',handle:'PRIVATE_HANDLE',avatar_url:'PRIVATE_AVATAR',photos:[],items:[]};
  return new native.Response(JSON.stringify(rpcStatus===200?{status:200,meal}:{status:rpcStatus}),{status:200,headers:{'Content-Type':'application/json'}});
 };
 const globals={...native,crypto,URL,process:{env},fetch:fetcher,console:{error:(...args)=>logs.push(args)},setTimeout(fn,ms){const timer=setTimeout(fn,ms);timer.unref?.();timers.add(timer);return timer;},clearTimeout(timer){timers.delete(timer);clearTimeout(timer);}};
 const load=(path,deps,overrides={})=>{const exports={};vm.runInNewContext(source(path),{...globals,...overrides,exports,require(name){if(!(name in deps))throw Error('Unexpected source dependency '+name);return deps[name];}},{filename:path});return exports;};
 // Baseline compatibility makes the RED cases exercise main's old behavior,
 // rather than fail only because the diagnostic module did not exist there.
 const diagnostics=existsSync(new URL('../../src/lib/sharing/diagnostics.ts',import.meta.url))?load('src/lib/sharing/diagnostics.ts',{}):{};
 const cancellation=load('src/lib/cancellation.ts',{});
 const helper=load('src/lib/supabase/cancellable-fetch.ts',{'@/lib/cancellation':cancellation});
 const admin=load('src/lib/supabase/admin.ts',{'@supabase/supabase-js':sdk,'./cancellable-fetch':helper});
 if(failure==='admin_client')admin.createAdminClient=()=>{throw privateError();};
 const crypt=load('src/lib/sharing/link-crypto.ts',{'server-only':{},'./diagnostics':diagnostics});
 const capability=load('src/lib/sharing/capability.ts',{'server-only':{},'./link-crypto':crypt,'./diagnostics':diagnostics});
 const read=load('src/lib/sharing/link-read.ts',{'server-only':{},'@/lib/cancellation':cancellation,'@/lib/supabase/admin':admin,'./capability':capability,'./diagnostics':diagnostics,'@/lib/social/shared-numbers':load('src/lib/social/shared-numbers.ts',{})});
 const forbidden=()=>{throw Error('Capability middleware must not construct Auth or read account data');};
 const sharedReturn=load('src/lib/auth/shared-return.ts',{});
 const middlewarePrivileged={admin:0,audit:0};
 const middleware=load('src/middleware.ts',{
  '@/lib/auth/shared-return':sharedReturn,
  '@/lib/supabase/admin':{createAdminClient:()=>{middlewarePrivileged.admin++;throw Error('Capability middleware must not construct an admin audit client');}},
  '@/lib/admin/page-audit':{ADMIN_OPEN_HEADER:'x-mfa-admin-open',auditAdminPage:()=>{middlewarePrivileged.audit++;throw Error('Capability middleware must not audit an admin view');}},
  '@/lib/cancellation':cancellation,'@/lib/sharing/link-read':read,'@/lib/sharing/capability':capability,
  '@/lib/auth/person-status':{personStatusResponse:forbidden},
  '@/i18n/locales':{isLocale:()=>false},'@/lib/auth/verified-cookie':{verifiedUserCookie:forbidden},
  '@/lib/auth/verified-user-header':{VERIFIED_USER_HEADER:'x-mfa-verified-user'},'@/lib/auth/media-session-epoch':{mediaSessionEpoch:forbidden},
  'next/server':{NextResponse},'@supabase/ssr':{createServerClient:forbidden},
  '@/lib/auth/admin-access':{adminRequestAllowed:forbidden,adminNotFoundResponse:forbidden},
  '@/lib/auth/post-access':{postRequestAllowed:forbidden},'@/lib/auth/session-cookies':{sessionCookieBridge:forbidden},
 // The real NextResponse/NextRequest imports belong to Node's framework realm.
 // Keep their forwarded headers in that realm; all earlier lookup/SDK/crypto/
 // cancellation modules retain the Edge globals installed above.
 },{Headers:globalThis.Headers});
 return{logs,calls,env,crypt,capability,diagnostics,
  request:(headers={},host='https://synthetic-app.invalid')=>new NextRequest(host+'/s/'+fixtureSecret,{headers}),
  async run(request){const result=await middleware.middleware(request);if(middlewarePrivileged.admin||middlewarePrivileged.audit)throw Error('Unexpected middleware admin/audit call');return result;},
  dispose(){for(const timer of timers)clearTimeout(timer);timers.clear();},
 };
}
