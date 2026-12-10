import test from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';import ts from 'typescript';import{readFileSync}from'node:fs';
import {AuthSessionMissingError,isAuthSessionMissingError} from '@supabase/supabase-js';
import {createTranslator} from 'next-intl';
import {failureFromResponse} from '../src/lib/posts/capture-failure.ts';
import {renderFailureMessage} from '../src/i18n/failure-code.ts';
import {firstHandleFailureKey} from '../src/lib/auth/first-profile.ts';
import * as handles from '../src/lib/auth/handle.ts';
function load(path,deps){const exports={};vm.runInNewContext(ts.transpileModule(readFileSync(new URL(path,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,require:n=>{assert.ok(deps[n],n);return deps[n];},Response,Request,Object});return exports;}
const helper=load('../src/lib/profile/handle.ts',{'@/lib/auth/handle':handles});
function fixture({old='old',readError=null,writeError=null,result='new',user={id:'owner',is_anonymous:false},identityError=null}={}){
 const calls=[];let writing=false;
 const query={select(){return query;},eq(k,v){calls.push(['eq',k,v]);return query;},update(v){writing=true;calls.push(['update',v]);return query;},async maybeSingle(){return writing?{data:result===null?null:{handle:result},error:writeError}:{data:old===null?null:{handle:old},error:readError};}};
 const db={auth:{getUser:async()=>({data:{user},error:identityError})},from:t=>{assert.equal(t,'profiles');return query;}};
 const route=load('../src/app/api/profile/handle/route.ts',{'@supabase/supabase-js':{isAuthSessionMissingError},'@/lib/supabase/server':{createClient:async()=>db},'@/lib/profile/handle':helper});
 return{calls,db,run:body=>route.PATCH(new Request('https://app.test/api/profile/handle',{method:'PATCH',body:JSON.stringify(body)}))};
}
test('actual route uses shared trim validator, verified owner RLS client and compare-and-swap',async()=>{
 const f=fixture(),r=await f.run({handle:' new '});assert.equal(r.status,200);assert.deepEqual(await r.json(),{handle:'new'});assert.equal(r.headers.get('cache-control'),'private, no-store');
 assert.deepEqual(JSON.parse(JSON.stringify(f.calls)),[['eq','id','owner'],['update',{handle:'new'}],['eq','id','owner'],['eq','handle','old']]);
});
test('taken invalid unchanged signedout and foreign targets have distinct localized message keys',async()=>{
 const cases=[[{writeError:{code:'23505'}},{handle:'new'},409,'handleTaken'],[{}, {handle:''},400,'handleInvalid'],[{}, {handle:'old'},409,'handleUnchanged'],[{}, {handle:'OLD'},409,'handleUnchanged'],[{user:null},{handle:'new'},401,'handleSignedOut'],[{}, {handle:'new',user_id:'other'},403,'handleForbidden'],[{user:{id:'owner',is_anonymous:true}},{handle:'new'},403,'handleForbidden']];
 for(const[options,body,status,key]of cases){const f=fixture(options),r=await f.run(body);assert.equal(r.status,status);assert.equal((await r.json()).message_code,key);if(key!=='handleTaken')assert.equal(f.calls.some(c=>c[0]==='update'),false);for(const locale of ['en','ja'])assert.equal(typeof JSON.parse(readFileSync(new URL('../messages/'+locale+'.json',import.meta.url))).api[key],'string');}
});
test('shared UTF16 length and NUL rules match signup, malformed bodies never write',async()=>{
 for(const value of [null,7,'x'.repeat(81),'🍚'.repeat(41),'a\0b']){const f=fixture(),r=await f.run({handle:value});assert.equal(r.status,400);assert.equal(f.calls.some(c=>c[0]==='update'),false);}
 for(const body of [null,[],{handle:'new',role:'admin'},{user_id:'owner'}]){const f=fixture(),r=await f.run(body);assert.equal(r.status,400);assert.equal(f.calls.length,0);}
});
test('query failures and concurrent missing updates refuse success without exposing backend details',async()=>{
 for(const options of [{readError:{message:'PRIVATE'}},{writeError:{message:'PRIVATE'}},{result:null},{result:'wrong'},{identityError:{message:'PRIVATE'}}]){const f=fixture(options),r=await f.run({handle:'new'});assert.equal(r.status,503);assert.deepEqual(await r.json(),{message_code:'handleFailure'});}
 const f=fixture({old:null}),r=await f.run({handle:'new'});assert.equal(r.status,403);assert.equal(f.calls.some(c=>c[0]==='update'),false);
});

test('actual SDK missing session and invalid tokens are signed out; network outage remains unavailable',async()=>{
 for(const error of [new AuthSessionMissingError(),{status:401},{code:'bad_jwt'},{code:'session_not_found'}]){
  const f=fixture({user:null,identityError:error}),r=await f.run({handle:'new'});assert.equal(r.status,401);assert.equal((await r.json()).message_code,'handleSignedOut');assert.equal(f.calls.length,0);
 }
 const f=fixture({user:null,identityError:{name:'AuthRetryableFetchError',status:503}}),r=await f.run({handle:'new'});assert.equal(r.status,503);assert.equal((await r.json()).message_code,'handleFailure');assert.equal(f.calls.length,0);
});

test('all six handle failure codes survive the actual response decoder and render localized sentences',()=>{
 for(const locale of ['en','ja']){
  const messages=JSON.parse(readFileSync(new URL('../messages/'+locale+'.json',import.meta.url)));
  const translators=Object.fromEntries(['api','capture'].map(namespace=>[namespace,createTranslator({locale,messages,namespace,onError(error){throw error;}})]));
  for(const code of ['handleInvalid','handleTaken','handleUnchanged','handleSignedOut','handleForbidden','handleFailure']){
   const failure=failureFromResponse({message_code:code});assert.equal(failure.code,code);
   assert.equal(renderFailureMessage(failure.code,undefined,translators),messages.api[code]);
  }
 }
});

test('existing signup handle failure still renders through the auth namespace in both locales',()=>{
 const key=firstHandleFailureKey('Your handle could not be saved. Try again.');
 assert.equal(key,'handleFailure');
 for(const locale of ['en','ja']){
  const messages=JSON.parse(readFileSync(new URL('../messages/'+locale+'.json',import.meta.url)));
  const auth=createTranslator({locale,messages,namespace:'auth',onError(error){throw error;}});
  assert.equal(auth(key),messages.auth.handleFailure);assert.ok(auth(key).length>0);
 }
});
