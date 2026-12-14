import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import ts from 'typescript';
import {readFileSync} from 'node:fs';
import * as joinHelpers from '../src/lib/auth/anonymous-join.ts';
import * as handles from '../src/lib/auth/handle.ts';
import {authRedirectOrigin} from '../src/lib/auth/redirect-origin.ts';
import {englishIntlServer} from './fixtures/english-intl.mjs';
import * as confirmedAccount from '../src/lib/auth/confirmed-account.ts';

const id='10000000-0000-4000-8000-000000000001';
const confirmed={id,is_anonymous:false,email:'a@example.com',email_confirmed_at:'2026-12-10T00:00:00Z'};
function fixture({user={id,is_anonymous:true},owned=true,origin='https://noexcusesfoodapp.tech',throwAt=null,passwordError=null,after=null,existingHandle=null}={}){
 const calls=[],cookieWrites=[],attributions=[],exports={};let checks=0,profile={id,handle:existingHandle};
 const auth={getUser:async()=>{if(throwAt==='identity')throw Error('PRIVATE');checks++;return {data:{user:checks>1&&after?after:user},error:null};},
  updateUser:async(...args)=>{calls.push(['authUpdate',...args]);if(throwAt==='update')throw Error('PRIVATE');return {data:{user},error:args[0].password?passwordError:null};},
  signUp:()=>assert.fail('Second account creation'),signOut:()=>assert.fail('Session removed')};
 const admin={auth:{admin:{getUserById:async uid=>{assert.equal(uid,id);return {data:{user},error:null};}}},from(table){
  let updating=null;
  const query={
   select(){return query;},
   eq(key,uid){assert.equal(key,table==='profiles'?'id':'user_id');assert.equal(uid,id);return query;},
   is(key,value){assert.equal(key,'handle');assert.equal(value,null);return query;},
   async maybeSingle(){
    if(throwAt==='reservation'&&table==='anonymous_meal_reservations')throw Error('PRIVATE');
    if(updating){if(profile.handle!==null)return {data:null,error:null};profile={...profile,...updating};calls.push(['profileUpdate',updating]);}
    return {data:table==='profiles'?profile:owned?{user_id:id}:null,error:null};
   },
  };
  return {...query,update(row){updating=row;return query;}};
 }};
 const deps={'@/lib/auth/confirmed-account':confirmedAccount,'@/lib/sharing/attribution-auth':{captureAuthAttribution:async id=>{attributions.push(id);}},'next/headers':{headers:async()=>({get:()=>origin}),cookies:async()=>({set:(...args)=>cookieWrites.push(args)})},'next-intl/server':englishIntlServer,'next/navigation':{redirect:url=>{throw Object.assign(Error('redirect'),{url});}},'@/lib/supabase/server':{createClient:async()=>({auth})},'@/lib/supabase/admin':{createAdminClient:()=>admin},'./redirect-origin':{authRedirectOrigin},'./anonymous-join':joinHelpers,'./handle':handles};
 vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/lib/auth/join-actions.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,require:name=>{assert.ok(deps[name],name);return deps[name];}});
 const form=new FormData();form.set('email','a@example.com');form.set('handle',' chosen ');form.set('password','PRIVATE-PASSWORD');form.set('user_id','foreign');
 return {calls,cookieWrites,attributions,form,get profile(){return profile;},run:()=>exports.joinAnonymous({revision:0},form)};
}
test('actual guest join action sends only email and chosen handle, preserves UID and clears password from returned state',async()=>{
 const f=fixture(),result=await f.run();assert.equal(result.error,null);assert.ok(result.notice);assert.equal(result.revision,1);
 assert.deepEqual(f.calls,[['authUpdate',{email:'a@example.com',data:{pending_handle:'chosen'}},{emailRedirectTo:'https://noexcusesfoodapp.tech/auth/callback?flow=anonymous-join'}]]);
 assert.equal(f.cookieWrites[0][1],id);assert.equal(f.cookieWrites[0][2].httpOnly,true);assert.doesNotMatch(JSON.stringify(result),/PRIVATE|foreign/);assert.deepEqual(f.attributions,[]);
});
test('actual verified conversion completes only its placeholder and delegates credentials to recovery',async()=>{
 const f=fixture({user:confirmed});await assert.rejects(f.run(),e=>e.url==='/reset-password');assert.equal(f.profile.handle,'chosen');assert.deepEqual(f.attributions,[id]);assert.deepEqual(JSON.parse(JSON.stringify(f.calls)),[['profileUpdate',{handle:'chosen'}]]);
});
test('a completed same-handle retry requires recovery instead of changing its password',async()=>{
 const f=fixture({user:confirmed,existingHandle:'chosen'});await assert.rejects(f.run(),e=>e.url==='/reset-password');assert.equal(f.calls.length,0);
});
test('missing own first-meal receipt, unconfirmed conversion, foreign email and unaccepted origin refuse before writes',async()=>{
 for(const args of [{owned:false},{user:{...confirmed,email_confirmed_at:null}},{user:{...confirmed,email:'other@example.com'}},{origin:'https://evil.invalid'}]){
  const f=fixture(args),result=await f.run();assert.ok(result.error);assert.equal(f.calls.length,0);assert.equal(f.cookieWrites.length,0);
 }
});
test('an already password-bearing converted account cannot change credentials through a surviving receipt',async()=>{
 const f=fixture({user:confirmed,existingHandle:'chosen'});
 f.form.set('current_password','SUBMITTED-CURRENT');
 await assert.rejects(f.run(),e=>e.url==='/reset-password');
 assert.equal(f.calls.length,0);assert.equal(f.profile.handle,'chosen');
});
test('session changing after placeholder completion never reports completed joining',async()=>{
 const f=fixture({user:confirmed,after:{...confirmed,id:'other'}});const result=await f.run();assert.ok(result.error);assert.doesNotMatch(JSON.stringify(result),/PRIVATE/);
});
test('transport failures become visible safe retries rather than an unhandled action rejection',async()=>{
 for(const throwAt of ['identity','reservation','update']){const f=fixture({throwAt});const result=await f.run();assert.ok(result.error);assert.doesNotMatch(JSON.stringify(result),/PRIVATE/);}
});

test('guest identity changing between receipt verification and linking refuses before updating email',async()=>{
 const f=fixture({after:{id:'other',is_anonymous:true}});const result=await f.run();assert.ok(result.error);assert.equal(f.calls.length,0);assert.equal(f.cookieWrites.length,0);
});
