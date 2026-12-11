import {chosenHandleModules} from './fixtures/chosen-handle-modules.mjs';
import {ensureInitialProfile} from '../src/lib/auth/initial-profile.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import ts from 'typescript';
import {readFileSync} from 'node:fs';
import {createElement} from 'react';
import {englishIntlServer} from './fixtures/english-intl.mjs';
import {authRedirectOrigin} from '../src/lib/auth/redirect-origin.ts';
import {HANDLE_MAX_LENGTH} from '../src/lib/auth/handle.ts';
import {pendingHandle} from '../src/lib/auth/pending-handle.ts';
function load(file,deps){const exports={};vm.runInNewContext(ts.transpileModule(readFileSync(process.env.MFA_AUTH_SOURCE_ROOT?process.env.MFA_AUTH_SOURCE_ROOT+'/'+file:new URL('../'+file,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.React}}).outputText,{exports,URL,React:{createElement},require:n=>{assert.ok(n in chosenHandleModules||n in deps,n);return chosenHandleModules[n]??deps[n]}});return exports;}
const redirect=url=>{throw Object.assign(Error('redirect'),{url});};
function signup({origin='https://noexcusesfoodapp.tech',handle='  my_handle  '}={}){
 const calls=[],deps={'next-intl/server':englishIntlServer,'next/headers':{headers:async()=>({get:()=>origin})},'next/navigation':{redirect},'@/lib/brand':{SITE_URL:'https://noexcusesfoodapp.tech'},'@/lib/auth/redirect-origin':{authRedirectOrigin},'@/lib/auth/handle':{HANDLE_MAX_LENGTH},'@/lib/auth/initial-profile':{ensureInitialProfile},'@/lib/auth/pending-handle':{pendingHandle},'@/lib/auth/end-session':{},'@/lib/supabase/admin':{createAdminClient:()=>{throw Error('No unverified write');}},'@/lib/supabase/server':{createClient:async()=>({auth:{signUp:async value=>{calls.push(value);return{data:{user:{id:'unconfirmed'},session:null},error:null}}}})}};
 const {signUp}=load('src/lib/auth/actions.ts',deps),form=new FormData();form.set('handle',handle);form.set('email','new@example.com');form.set('password','private-password');form.set('h-captcha-response',' token ');
 return{calls,run:()=>signUp({},form)};
}
test('confirmation signup stores the normalized chosen handle and trusted callback plus captcha',async()=>{const f=signup();const result=await f.run();assert.equal(f.calls.length,1);assert.deepEqual(JSON.parse(JSON.stringify(f.calls[0].options)),{emailRedirectTo:'https://noexcusesfoodapp.tech/auth/callback',data:{pending_handle:'my_handle'},captchaToken:'token'});assert.equal(result.handle,'  my_handle  ');assert.equal(result.handleError,null);assert.ok(!('password'in result));});
test('invalid handles refuse before Auth with an inline field error and no password echo',async()=>{for(const handle of['','  ','x'.repeat(81),'bad\0handle']){const f=signup({handle});const result=await f.run();assert.equal(f.calls.length,0);assert.equal(result.handle,handle);assert.equal(result.error,null);assert.equal(result.handleError,'Enter a handle of 1 to 80 characters.');assert.ok(!('password' in result));}});
test('untrusted origins visibly refuse before Auth and retain safe entered fields',async()=>{for(const origin of[null,'http://app.invalid','https://evil.invalid/path','https://user:secret@evil.invalid','null']){const f=signup({origin});const result=await f.run();assert.equal(f.calls.length,0);assert.equal(result.error,'Open https://noexcusesfoodapp.tech and try again.');assert.equal(result.handle,'  my_handle  ');assert.equal(result.handleError,null);assert.ok(!('password' in result));}});
test('both production hosts retain their initiating callback origin',()=>{for(const origin of['https://noexcusesfoodapp.tech','https://my-food-ai-ten.vercel.app'])assert.equal(authRedirectOrigin(origin),origin);});
function choose(user,error=null,query={}){const AuthField=()=>null,noop=()=>null;const page=load('src/app/(auth)/choose-handle/page.tsx',{'next-intl/server':englishIntlServer,'react':{createElement,Suspense:noop},'next/server':{connection:async()=>{}},'next/navigation':{redirect},'@/lib/auth/actions':{chooseHandle:noop},'@/lib/supabase/server':{createClient:async()=>({auth:{getUser:async()=>({data:{user},error})}})},'@/lib/auth/handle':{HANDLE_MAX_LENGTH},'@/lib/auth/initial-profile':{ensureInitialProfile},'@/lib/auth/pending-handle':{pendingHandle},'@/components/ui/Button':{Button:noop},'../_components/AuthShell':{AuthShell:noop},'../_components/AuthField':{AuthField},'../_components/AuthPieces':{AuthHeader:noop,AuthErrorBanner:noop,AuthBackRow:noop}});
 return{AuthField,async render(){const node=page.default({searchParams:Promise.resolve(query)});return node.props.children.type(node.props.children.props)}};
}
function find(node,type){if(!node||typeof node!=='object')return null;if(node.type===type)return node;for(const child of[node.props?.children].flat(Infinity)){const match=find(child,type);if(match)return match;}return null;}
test('choose handle reads only verified current-user metadata, does no profile write, and prefills valid values',async()=>{for(const [metadata,expected]of[[{pending_handle:' alice '},'alice'],[{pending_handle:'bob'},'bob'],[{pending_handle:7},''],[{pending_handle:'x'.repeat(81)},''],[{},'']]){const f=choose({id:'current',user_metadata:metadata});assert.equal(find(await f.render(),f.AuthField).props.defaultValue,expected);}});
test('signed-out or failed verification never renders a metadata suggestion',async()=>{for(const args of[[null],[{id:'untrusted',user_metadata:{pending_handle:'planted'}},{message:'PRIVATE'}]])await assert.rejects(choose(...args).render(),e=>e.url==='/welcome');});

test('missing signup Origin refuses email and never echoes a password',async()=>{const f=signup({origin:null});const result=await f.run();assert.equal(f.calls.length,0);assert.equal(result.error,'Open https://noexcusesfoodapp.tech and try again.');assert.ok(!('password' in result));});

test('verified recovery prefills the typed query handle before prior metadata',async()=>{const f=choose({id:'current',user_metadata:{pending_handle:'prior'}},null,{handle:' chosen '});assert.equal(find(await f.render(),f.AuthField).props.defaultValue,'chosen');});

test('signed-out handle page keeps a validated shared destination through sign-in retry',async()=>{for(const target of ['/people/alice','//evil.invalid','/people/%2e%2e'])await assert.rejects(choose(null,null,{returnTo:target}).render(),e=>{const url=new URL(e.url,'https://app.invalid');assert.equal(url.pathname,'/welcome');assert.equal(url.searchParams.get('returnTo'),target==='/people/alice'?target:null);return true;});});
