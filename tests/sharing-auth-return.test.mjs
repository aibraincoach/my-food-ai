import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import ts from 'typescript';
import {readFileSync} from 'node:fs';
import {NextRequest,NextResponse} from 'next/server.js';
import * as returns from '../src/lib/auth/shared-return.ts';
import {englishIntlServer} from './fixtures/english-intl.mjs';
import {authRedirectOrigin} from '../src/lib/auth/redirect-origin.ts';
import * as handle from '../src/lib/auth/handle.ts';
import * as first from '../src/lib/auth/first-profile.ts';
import {pendingHandle} from '../src/lib/auth/pending-handle.ts';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
function load(file,deps){const exports={};vm.runInNewContext(ts.transpileModule(read(file),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,URL,console:{error(){}},process:{env:{}},require:name=>{assert.ok(name in deps,name);return deps[name];}});return exports;}
const paths=['/people/alice','/people/'+encodeURIComponent('田中 food'),'/social/12345678-1234-1234-1234-123456789abc','/m/23456789','/s/'+'A'.repeat(22)];
const unsafe=['https://evil.invalid','//evil.invalid','/\\evil.invalid','/people/../admin','/people/%2e%2e','/people/%2f%2fevil.invalid','/people/%5cevil','/people/%00x','/people/%2500x?x=y','/people/alice#x','/people/alice?next=//evil','/people/%','/admin','/posts/private','/choose-handle','/people/alice/followers','/s/nope',undefined,null,[],{}];
test('return validator admits only existing shared-content paths and rejects open redirects/traversal',()=>{for(const path of paths)assert.equal(returns.sharedReturnTo(path),path);for(const path of unsafe)assert.equal(returns.sharedReturnTo(path),null,String(path));assert.equal(returns.withSharedReturn('/sign-up',null),'/sign-up');});
function fixture({session=true,profileFailure=false,signInError=null,identityFailure=null}={}){
 const calls=[],attributions=[],ended=[],user={id:'verified',user_metadata:{pending_handle:'visitor'}},auth={signUp:async args=>{calls.push(args);return{data:{user,session:session?{user}:null},error:null}},getUser:async()=>{if(identityFailure==='throw')throw Error('PRIVATE identity failure');return{data:{user:identityFailure?null:user},error:identityFailure==='error'?{message:'PRIVATE identity failure'}:null};},signInWithPassword:async()=>({data:{user:signInError?null:user},error:signInError}),exchangeCodeForSession:async()=>({error:null})};
 const deps={'@/lib/sharing/attribution-auth':{captureAuthAttribution:async id=>{attributions.push(id);}},'@/lib/auth/shared-return':returns,'next-intl/server':{getTranslations:arg=>englishIntlServer.getTranslations(typeof arg==='string'?arg:arg.namespace)},'next/headers':{headers:async()=>({get:()=> 'https://noexcusesfoodapp.tech'})},'next/navigation':{redirect:url=>{throw Object.assign(Error('redirect'),{url});}},'@/lib/brand':{SITE_URL:'https://noexcusesfoodapp.tech'},'@/lib/auth/redirect-origin':{authRedirectOrigin},'@/lib/auth/handle':handle,'@/lib/auth/first-profile':{...first,saveFirstHandle:async()=>profileFailure?'That handle is taken. Choose another.':null},'@/lib/auth/initial-profile':{InitialProfileFailure:class extends Error{},ensureInitialProfile:async()=>{if(profileFailure)throw Error('fixture profile failure');return{created:true};}},'@/lib/auth/end-session':{endCurrentSession:async()=>{ended.push(true);}},'@/lib/supabase/server':{createClient:async()=>({auth})},'@/lib/supabase/admin':{createAdminClient:()=>({})},'@/lib/auth/pending-handle':{pendingHandle},'@/i18n/locales':{resolveLocale:()=> 'en'},'next/server':{NextResponse},'@supabase/ssr':{createServerClient:()=>({auth})}};
 return{calls,attributions,ended,actions:load('src/lib/auth/actions.ts',deps),callback:load('src/app/auth/callback/route.ts',deps).GET};
}
function form(target){const f=new FormData();f.set('email','new@example.com');f.set('password','PRIVATE');f.set('handle','visitor');if(target!==undefined)f.set('returnTo',target);return f;}
for(const target of paths)test('verified signup, sign-in, confirmation and handle completion return to '+target,async()=>{
 const f=fixture();await assert.rejects(f.actions.signUp({},form(target)),e=>e.url===target);await assert.rejects(f.actions.signIn(form(target)),e=>e.url===target);await assert.rejects(f.actions.chooseHandle(form(target)),e=>e.url===target);
 const waiting=fixture({session:false}),state=await waiting.actions.signUp({},form(target));assert.ok(state.error);assert.ok(!JSON.stringify(state).includes('PRIVATE'));
 const callback=new URL(waiting.calls[0].options.emailRedirectTo);assert.equal(callback.origin,'https://noexcusesfoodapp.tech');assert.equal(callback.searchParams.get('returnTo'),target);callback.searchParams.set('code','verified-code');
 const result=await f.callback(new NextRequest(callback));assert.equal(new URL(result.headers.get('location')).pathname,target);
});
test('profile failure keeps destination through recovery and rejected sign-in retry',async()=>{const target='/people/alice',f=fixture({profileFailure:true,signInError:{code:'invalid_credentials',message:'PRIVATE'}});for(const action of[()=>f.actions.signUp({},form(target)),()=>f.actions.chooseHandle(form(target)),()=>f.actions.signIn(form(target))])await assert.rejects(action(),e=>{assert.equal(new URL(e.url,'https://app.invalid').searchParams.get('returnTo'),target);assert.ok(!e.url.includes('PRIVATE'));return true;});const response=await f.callback(new NextRequest('https://app.invalid/auth/callback?code=x&returnTo='+encodeURIComponent(target)));const u=new URL(response.headers.get('location'));assert.equal(u.pathname,'/choose-handle');assert.equal(u.searchParams.get('returnTo'),target);});
test('forged destination never changes normal onboarding or callback routing',async()=>{for(const target of unsafe.filter(v=>typeof v==='string')){const f=fixture();await assert.rejects(f.actions.signUp({},form(target)),e=>e.url==='/first-meal');await assert.rejects(f.actions.signIn(form(target)),e=>e.url==='/');const r=await f.callback(new NextRequest('https://app.invalid/auth/callback?code=x&returnTo='+encodeURIComponent(target)));assert.equal(new URL(r.headers.get('location')).pathname,'/first-meal');}});
test('existing meal CTA and profile/auth routes carry destination without introducing visible controls',()=>{
 for(const [file,path]of[['src/app/social/[id]/page.tsx',"'/social/'+card.id"],['src/app/s/[secret]/page.tsx',"'/s/'+secret"]]){const s=read(file);assert.ok(s.includes("withSharedReturn('/sign-up',"+path+")"));assert.match(s,/joinToFollow/);}
 for(const file of['src/app/(auth)/_components/SignUpForm.tsx','src/app/(auth)/_components/EmailSignInForm.tsx','src/app/(auth)/choose-handle/page.tsx'])assert.match(read(file),/type="hidden" name="returnTo" value=\{returnTo\}/);
 assert.match(read('src/middleware.ts'),/withSharedReturn\("\/welcome",pathname\)/);assert.match(read('src/components/social/PersonProfile.tsx'),/t\('actions.request'\)/);
});
test('cancelled confirmation keeps only a validated retry destination',async()=>{for(const target of ['/people/alice','//evil.invalid']){const r=await fixture().callback(new NextRequest('https://app.invalid/auth/callback?error=access_denied&returnTo='+encodeURIComponent(target)));const u=new URL(r.headers.get('location'));assert.equal(u.pathname,'/welcome');assert.equal(u.searchParams.get('returnTo'),target==='/people/alice'?target:null);assert.equal(u.searchParams.get('error'),'Sign-in was cancelled.');}});

for(const failure of ['throw','error','missing'])test('callback '+failure+' after successful exchange keeps only validated auth retry destination',async()=>{
 for(const target of ['/people/alice','/social/12345678-1234-1234-1234-123456789abc','//evil.invalid','/people/%2e%2e']){
  const result=await fixture({identityFailure:failure}).callback(new NextRequest('https://app.invalid/auth/callback?code=verified-exchange&returnTo='+encodeURIComponent(target)));
  const url=new URL(result.headers.get('location'));assert.equal(url.pathname,'/welcome');assert.equal(url.searchParams.get('returnTo'),returns.sharedReturnTo(target));assert.equal(url.searchParams.get('error'),'Sign-in could not be completed. Try again.');assert.doesNotMatch(url.href,/PRIVATE/);
 }
});
for(const failure of ['error','missing'])test('choose-handle '+failure+' identity preserves only safe retry routing',async()=>{
 for(const target of ['/people/alice','/s/'+'A'.repeat(22),'//evil.invalid','/people/%2e%2e'])await assert.rejects(fixture({identityFailure:failure}).actions.chooseHandle(form(target)),e=>{const u=new URL(e.url,'https://app.invalid');assert.equal(u.pathname,'/welcome');assert.equal(u.searchParams.get('returnTo'),returns.sharedReturnTo(target));assert.doesNotMatch(u.href,/PRIVATE/);return true;});
});

test('only verified Auth identities reach attribution, never a submitted user id or failed signup',async()=>{const f=fixture(),data=form('/s/'+'A'.repeat(22));data.set('user_id','forged');await assert.rejects(f.actions.signUp({},data),e=>e.url.startsWith('/s/'));await assert.rejects(f.actions.signIn(data),e=>e.url.startsWith('/s/'));await assert.rejects(f.actions.chooseHandle(data),e=>e.url.startsWith('/s/'));await f.callback(new NextRequest('https://app.invalid/auth/callback?code=x'));assert.deepEqual(f.attributions,['verified','verified','verified','verified']);for(const options of [{session:false},{identityFailure:'error'},{identityFailure:'throw'}]){const failed=fixture(options);await failed.actions.signUp({},data);assert.deepEqual(failed.attributions,[]);assert.equal(failed.ended.length,options.identityFailure?1:0);}});
