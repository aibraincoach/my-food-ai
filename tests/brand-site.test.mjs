import * as sharedReturn from '../src/lib/auth/shared-return.ts';
import {chosenHandleModules} from './fixtures/chosen-handle-modules.mjs';
import * as cancellationModule from '../src/lib/cancellation.ts';
import * as shareCapability from '../src/lib/sharing/capability.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {APP_NAME,SITE_URL,publicAppUrl,brandMessages} from '../src/lib/brand.ts';
import {ensureInitialProfile} from '../src/lib/auth/initial-profile.ts';
import {authRedirectOrigin} from '../src/lib/auth/redirect-origin.ts';

test('one brand authority supplies both languages without mutating source messages',()=>{
 for(const locale of ['en','ja']){
  const raw=JSON.parse(fs.readFileSync(new URL('../messages/'+locale+'.json',import.meta.url)));
  const messages=brandMessages(raw);
  assert.ok(messages.about.title.includes(APP_NAME));
  assert.ok(raw.about.title.includes('__APP_NAME__'));
  assert.ok(!JSON.stringify(messages).includes('__APP_NAME__'));
 }
});
test('canonical public links preserve paths and query and refuse alternate origins',()=>{
 assert.equal(publicAppUrl('/welcome?q=meal'),SITE_URL+'/welcome?q=meal');
 for(const path of ['https://evil.invalid/','//evil.invalid/','/\\evil.invalid/'])assert.throws(()=>publicAppUrl(path));
});
test('auth callback origins preserve both hosts and refuse forged, credentialed or path-bearing origins',()=>{
 for(const origin of ['https://noexcusesfoodapp.tech','https://my-food-ai-ten.vercel.app'])assert.equal(authRedirectOrigin(origin),origin);
 for(const origin of [null,'https://evil.invalid','https://noexcusesfoodapp.tech.evil.invalid','https://user@noexcusesfoodapp.tech','https://noexcusesfoodapp.tech/path','null'])assert.equal(authRedirectOrigin(origin),null);
});
function actions(file,origin){
 const calls=[],exports={},redirect=url=>{throw Object.assign(Error('redirect'),{url});};
 const deps={
  'next-intl/server':{getTranslations:async()=>(key,values)=>key==='openAppForEmail'?'Open '+values.site+' and try again.':key},
  'next/headers':{headers:async()=>({get:()=>origin})},'next/navigation':{redirect},
  '@/lib/brand':{SITE_URL},'@/lib/auth/initial-profile':{ensureInitialProfile},'@/lib/auth/redirect-origin':{authRedirectOrigin},
  '@/lib/auth/pending-handle':{pendingHandle:()=>true},
  '@/lib/auth/end-session':{},'@/lib/auth/recovery-session':{},
  '@/lib/supabase/admin':{},
  '@/lib/supabase/server':{createClient:async()=>({auth:{
   signUp:async value=>{calls.push(value.options.emailRedirectTo);return{data:{user:{id:'synthetic'},session:null},error:null};},
   resetPasswordForEmail:async(email,value)=>{calls.push(value.redirectTo);return{error:null};}
  }})}
 };
 vm.runInNewContext(ts.transpileModule(fs.readFileSync(new URL('../src/lib/auth/'+file,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,AbortSignal,require:name=>{if(name==='@/lib/cancellation')return cancellationModule;if(name in chosenHandleModules)return chosenHandleModules[name];assert.ok(name in deps,name);return deps[name];}});
 return{calls,exports};
}
test('actual signup and reset actions keep production host; forged Origin refuses without email',async()=>{
 for(const origin of ['https://noexcusesfoodapp.tech','https://my-food-ai-ten.vercel.app']){
  const expected=origin,form=new FormData();
  form.set('email','synthetic@example.invalid');form.set('handle','synthetic');form.set('password','synthetic-password');
  const signup=actions('actions.ts',origin);await signup.exports.signUp({},form);assert.deepEqual(signup.calls,[expected+'/auth/callback']);
  const reset=actions('password-reset.ts',origin);await assert.rejects(reset.exports.requestPasswordReset(form),e=>e.url==='/reset-password?sent=1');assert.deepEqual(reset.calls,[expected+'/auth/password-reset']);
 }
});
test('generated auth templates follow the single name authority and retain signed link expression',()=>{
 for(const name of ['confirmation.html','recovery.html','subjects.json']){
  const raw=fs.readFileSync(new URL('../supabase/templates/source/'+name,import.meta.url),'utf8');
  const generated=fs.readFileSync(new URL('../supabase/templates/'+name,import.meta.url),'utf8');
  assert.equal(generated,raw.replaceAll('__APP_NAME__',APP_NAME));
  if(name.endsWith('.html'))assert.equal((generated.match(/{{ .ConfirmationURL }}/g)||[]).length,1);
 }
});

test('forged auth origins are refused visibly before provider email calls',async()=>{
 const form=new FormData();form.set('email','synthetic@example.invalid');form.set('handle','synthetic');form.set('password','synthetic-password');
 for(const origin of [null,'https://evil.invalid','https://noexcusesfoodapp.tech.evil.invalid']){
  const signup=actions('actions.ts',origin);const result=await signup.exports.signUp({},form);assert.equal(result.error,'Open '+SITE_URL+' and try again.');assert.deepEqual(signup.calls,[]);
  const reset=actions('password-reset.ts',origin);await assert.rejects(reset.exports.requestPasswordReset(form),e=>e.url.includes(encodeURIComponent('Open '+SITE_URL+' and try again.')));assert.deepEqual(reset.calls,[]);
 }
});

test('public auth pages ignore forged canonical path without doing Auth work',async()=>{
 const middlewareSource=fs.readFileSync(new URL('../src/middleware.ts',import.meta.url),'utf8');
 const metadataSource=fs.readFileSync(new URL('../src/app/layout.tsx',import.meta.url),'utf8');
 const brand={APP_NAME,SITE_URL,publicAppUrl},noop=()=>{};
 for(const pathname of ['/sign-in','/sign-up','/reset-password','/new-password','/welcome']){
  const request={headers:new Headers({'x-mfa-app-path':'/forged','x-mfa-shell-locale':'en'}),nextUrl:new URL(SITE_URL+pathname+'?lang=ja')},exports={};
  const privileged={admin:0,audit:0};
  const deps={
   '@/lib/auth/person-status':{personStatusResponse:()=>assert.fail('Public auth must not render person status')},
   '@/lib/supabase/admin':{createAdminClient:()=>{privileged.admin++;assert.fail('Public auth must not construct privileged admin');}},
   '@/lib/admin/page-audit':{ADMIN_OPEN_HEADER:'x-mfa-admin-open',auditAdminPage:()=>{privileged.audit++;assert.fail('Public auth must not audit an admin view');}},
   '@/lib/sharing/link-read':{readLinkMeal:()=>assert.fail('Public auth must not read sharing')},
   '@/lib/sharing/capability':{shareSecretHash:()=>assert.fail('Public auth must not hash sharing'),linkFailure:()=>assert.fail('Public auth must not fail sharing'),LINK_HEADERS:{}},
   '@/i18n/locales':{isLocale:value=>['en','ja'].includes(value)},
   '@/lib/auth/verified-cookie':{},'@/lib/auth/verified-user-header':{VERIFIED_USER_HEADER:'x-verified'},
   '@/lib/auth/media-session-epoch':{},'@/lib/auth/admin-access':{},'@/lib/auth/post-access':{},
   '@/lib/auth/session-cookies':{sessionCookieBridge:()=>assert.fail('Public metadata must not construct Auth')},
   '@supabase/ssr':{createServerClient:()=>assert.fail('Public metadata must not construct Auth')},
   'next/server':{NextResponse:{next:({request})=>({forwarded:request.headers,headers:new Headers(),cookies:{set(){}}})}}
  };
  vm.runInNewContext(ts.transpileModule(middlewareSource,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,Headers,URL,require:name=>{if(name==='@/lib/cancellation')return cancellationModule;if(name in chosenHandleModules)return chosenHandleModules[name];assert.ok(name in deps,name);return deps[name];}});
  assert.ok(exports.config.matcher.includes(pathname),pathname+' must be matched');
  const response=await exports.middleware(request);assert.deepEqual(privileged,{admin:0,audit:0});assert.equal(response.forwarded.get('x-mfa-app-path'),pathname);assert.equal(response.forwarded.get('x-mfa-shell-locale'),'ja');
  const layout={};
  vm.runInNewContext(ts.transpileModule(metadataSource,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText,{exports:layout,URL,require:name=>name==='@/lib/cancellation'?cancellationModule:name==='@/lib/brand'?brand:name==='next/headers'?{headers:async()=>response.forwarded}:name==='next-intl/server'?{getTranslations:async()=>()=> 'Log your meals'}:name==='@/lib/theme/tokens'?{tokens:{colors:{surface:'#fff'}}}:{},process:{env:{}}});
  const metadata=await layout.generateMetadata();assert.equal(metadata.alternates.canonical,SITE_URL+pathname);assert.equal(metadata.openGraph.url,SITE_URL+pathname);assert.equal(metadata.openGraph.title,APP_NAME);assert.equal(metadata.openGraph.images[0].url,SITE_URL+'/icons/icon-512.png');
 }
});

test('configured development and preview origins work only in their own environment',()=>{
 const names=['NODE_ENV','VERCEL_ENV','APP_URL','VERCEL_URL'],old=Object.fromEntries(names.map(name=>[name,process.env[name]]));
 try{
  process.env.NODE_ENV='production';delete process.env.VERCEL_ENV;process.env.APP_URL=SITE_URL==='http://127.0.0.1:4312'?'http://127.0.0.1:4313':'http://127.0.0.1:4312';process.env.VERCEL_URL='approved-preview.vercel.app';
  assert.equal(authRedirectOrigin(process.env.APP_URL),null);assert.equal(authRedirectOrigin('https://approved-preview.vercel.app'),null);
  process.env.NODE_ENV='development';assert.equal(authRedirectOrigin(process.env.APP_URL),process.env.APP_URL);
  process.env.NODE_ENV='production';process.env.VERCEL_ENV='preview';assert.equal(authRedirectOrigin('https://approved-preview.vercel.app'),'https://approved-preview.vercel.app');
  assert.equal(authRedirectOrigin('https://other-preview.vercel.app'),null);
  process.env.APP_URL='https://user:secret@preview.invalid';assert.equal(authRedirectOrigin(process.env.APP_URL),null);
 }finally{for(const name of names){if(old[name]===undefined)delete process.env[name];else process.env[name]=old[name];}}
});
test('preview image and static assets remain crawlable',async()=>{
 const {default:robots}=await import('../src/app/robots.ts');const rules=robots().rules;
 assert.ok(rules.allow.includes('/icons/'));assert.ok(rules.allow.includes('/_next/static/'));assert.ok(rules.disallow.includes('/profile/'));
});

test('unmatched-page forged canonical headers cannot make metadata throw',async()=>{
 for(const value of ['https://evil.invalid','//evil.invalid','/\\evil.invalid','not-a-path','/path?poison']){
  const exports={},brand={APP_NAME,SITE_URL,publicAppUrl};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(new URL('../src/app/layout.tsx',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText,{exports,URL,require:name=>name==='@/lib/cancellation'?cancellationModule:name==='@/lib/brand'?brand:name==='next/headers'?{headers:async()=>new Headers({'x-mfa-app-path':value})}:name==='next-intl/server'?{getTranslations:async()=>()=> 'Log your meals'}:name==='@/lib/theme/tokens'?{tokens:{colors:{surface:'#fff'}}}:{},process:{env:{}}});
  const metadata=await exports.generateMetadata();assert.equal(metadata.alternates.canonical,SITE_URL+'/');
 }
});

test('an empty site URL uses the canonical brand origin',()=>{
 const exports={},brand=JSON.parse(fs.readFileSync(new URL('../src/lib/brand.json',import.meta.url),'utf8'));
 vm.runInNewContext(ts.transpileModule(fs.readFileSync(new URL('../src/lib/brand.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,{exports,URL,process:{env:{NEXT_PUBLIC_SITE_URL:''}},require:name=>{if(name==='@/lib/cancellation')return cancellationModule;assert.equal(name,'./brand.json');return brand;}});
 assert.equal(exports.SITE_URL,brand.siteUrl);
});

test('private sharing middleware takes lookup status and forwards only a checked hash',async()=>{
 const source=ts.transpileModule(fs.readFileSync(new URL('../src/middleware.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,secret='A'.repeat(22);
 for(const status of [404,200]){
  let reads=0;const privileged={admin:0,audit:0};const exports={},request={url:SITE_URL+'/s/'+secret,nextUrl:new URL(SITE_URL+'/s/'+secret),headers:new Headers({'x-mfa-link-checked':'forged','x-mfa-app-path':'/forged'})};
  const next=({request})=>Object.assign(new Response(null),{forwarded:request.headers});
  vm.runInNewContext(source,{exports,Headers,URL,Response,require(name){if(name==='@/lib/auth/shared-return')return sharedReturn;if(name==='@/lib/cancellation')return cancellationModule;
   if(name==='@/lib/auth/person-status')return{personStatusResponse:()=>assert.fail('Capability lookup must not render person status')};
   if(name==='@/lib/supabase/admin')return{createAdminClient:()=>{privileged.admin++;assert.fail('Sharing middleware must not construct privileged admin');}};
   if(name==='@/lib/admin/page-audit')return{ADMIN_OPEN_HEADER:'x-mfa-admin-open',auditAdminPage:()=>{privileged.audit++;assert.fail('Sharing middleware must not audit an admin view');}};
   if(name==='@/lib/sharing/link-read')return{readLinkMeal:async(got,value)=>{assert.equal(got,request);assert.equal(value,secret);reads++;return{status,meal:{caption:'PRIVATE_BODY_CANARY'}};}};
   if(name==='@/lib/sharing/capability')return shareCapability;
   if(name==='@/lib/auth/verified-user-header')return{VERIFIED_USER_HEADER:'x-verified'};
   if(name==='next/server')return{NextResponse:{next}};
   if(name==='@supabase/ssr')return{createServerClient:()=>assert.fail('Capability lookup must precede Auth')};
   if(name==='@/lib/auth/session-cookies')return{sessionCookieBridge:()=>assert.fail('Capability lookup must precede cookies')};
   if(['@/i18n/locales','@/lib/auth/verified-cookie','@/lib/auth/media-session-epoch','@/lib/auth/admin-access','@/lib/auth/post-access'].includes(name))return{};
   throw Error(name);
  }});
  const response=await exports.middleware(request);assert.deepEqual(privileged,{admin:0,audit:0});assert.equal(reads,1);assert.equal(response.status,status);const body=await response.text();assert.equal(body,status===404?'Not found':'');
  for(const[name,value]of Object.entries(shareCapability.LINK_HEADERS))assert.equal(response.headers.get(name),value);
  assert.equal(JSON.stringify([...response.headers]).includes(secret),false);assert.equal(body.includes('PRIVATE_BODY_CANARY'),false);
  if(status===200){assert.equal(response.forwarded.get('x-mfa-link-checked'),await shareCapability.shareSecretHash(secret));assert.equal(response.forwarded.get('x-mfa-app-path'),'/');assert.equal(JSON.stringify([...response.forwarded]).includes(secret),false);}
 }
});
