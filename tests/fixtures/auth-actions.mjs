// The real sign-in actions with a made-up sign-in service, cookie jar and address bar behind them.
import assert from 'node:assert/strict';import fs from 'node:fs';import vm from 'node:vm';import ts from 'typescript';
import * as errorCodes from '../../src/lib/auth/error-codes.ts';import * as returns from '../../src/lib/auth/shared-return.ts';
import * as firstProfile from '../../src/lib/auth/first-profile.ts';import * as steps from '../../src/lib/auth/entry-steps.ts';
import * as valid from '../../src/lib/auth/valid-email.ts';import {authRedirectOrigin} from '../../src/lib/auth/redirect-origin.ts';
const compile=file=>ts.transpileModule(fs.readFileSync(new URL('../../'+file,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const PERSON={id:'verified'};
export function authActions({origin='https://noexcusesfoodapp.tech',user=PERSON,session={user:PERSON},verified=PERSON,verifyError=null,error=null,throws=null,signOutError=null,db=null,scripts=true,profile={id:PERSON.id},profileError=null}={}){
 const calls=[],attributions=[],logs=[],jar=new Map(),fail=name=>{if(throws===name)throw Error('PRIVATE '+name);};
 const auth={
  signUp:async value=>{calls.push(['signUp',value]);fail('signUp');return {data:{user:error?null:user,session:error?null:session},error};},
  signInWithPassword:async value=>{calls.push(['signIn',value]);fail('signIn');return {data:{user:error?null:user},error};},
  getUser:async()=>{calls.push(['getUser']);fail('getUser');return {data:{user:verified},error:verifyError};},
  signOut:async value=>{calls.push(['signOut',value]);return {error:signOutError};},
 };
 const console={error:(...args)=>logs.push(args)},load=(file,deps)=>{const exports={};vm.runInNewContext(compile(file),{exports,URL,console,process:{env:{NODE_ENV:'production'}},require:name=>{assert.ok(name in deps,'Unexpected dependency '+name);return deps[name];}});return exports;};
 const cookies={cookies:async()=>({get:name=>jar.get(name),set:(name,value,options)=>jar.set(name,{value,options})}),headers:async()=>({get:()=>origin,has:name=>name==='next-action'&&scripts})};
 const actions=load('src/lib/auth/actions.ts',{
  '@/lib/sharing/attribution-auth':{captureAuthAttribution:async id=>{attributions.push(id);}},
  '@/lib/auth/shared-return':returns,'@/lib/auth/error-codes':errorCodes,'next/headers':cookies,
  '@/lib/auth/entry':load('src/lib/auth/entry.ts',{'./valid-email':valid}),'@/lib/auth/valid-email':valid,'@/lib/auth/entry-steps':steps,
  '@/lib/auth/entry-answer':load('src/lib/auth/entry-answer.ts',{'next/headers':cookies,'./error-codes':errorCodes}),
  '@/lib/auth/redirect-origin':{authRedirectOrigin},'@/lib/auth/first-profile':firstProfile,
  '@/lib/auth/has-handle':load('src/lib/auth/has-handle.ts',{'@/lib/cancellation':{abortSignals:AbortSignal}}),
  'next/navigation':{redirect:url=>{throw Object.assign(Error('redirect'),{url});}},
  '@/lib/supabase/server':{createClient:async()=>({auth,from:table=>{assert.equal(table,'profiles');const query={select:()=>query,eq:(name,id)=>{calls.push(['profile',id]);return query;},abortSignal:()=>query,maybeSingle:async()=>{fail('profile');return {data:profile,error:profileError};}};return query;}})},'@/lib/supabase/admin':{createAdminClient:()=>db??assert.fail('No database access here')},
  '@/lib/auth/end-session':{endCurrentSession:async()=>{calls.push(['end']);}},
 });
 const form=values=>{const data=new FormData();for(const [name,value] of Object.entries(values))if(value!==undefined)data.set(name,value);return data;};
 /** Presses a button: the state that comes back, or where the person is sent. */
 const press=async(intent,values={})=>{try{return {state:JSON.parse(JSON.stringify(await actions.enter(null,form({intent,email:'person@example.com',password:'PRIVATE-password',...values}))))};}catch(thrown){if(thrown.message!=='redirect')throw thrown;return {url:thrown.url};}};
 const go=async run=>{try{await run();}catch(thrown){if(thrown.message!=='redirect')throw thrown;return thrown.url;}};
 return {actions,calls,attributions,logs,jar,form,press,go,called:name=>calls.filter(call=>call[0]===name)};
}
