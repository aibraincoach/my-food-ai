import * as errorCodes from '../src/lib/auth/error-codes.ts';
import * as sharedReturn from '../src/lib/auth/shared-return.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import ts from 'typescript';
import {readFileSync} from 'node:fs';
import {NextRequest,NextResponse} from 'next/server.js';
import {resolveLocale} from '../src/i18n/locales.ts';
import {pendingHandle} from '../src/lib/auth/pending-handle.ts';
import {firstHandleFailureKey} from '../src/lib/auth/first-profile.ts';
import {englishIntl} from './fixtures/english-intl.mjs';

const id='10000000-0000-4000-8000-000000000001';
function fixture({expected=id,owned=true,identityError=null,missingUser=false}={}){
 const exports={},reads=[],attributions=[];
 const deps={'@/lib/sharing/attribution-auth':{captureAuthAttribution:async id=>{attributions.push(id);}},
  '@/lib/auth/shared-return':sharedReturn,
  'next-intl/server':{getTranslations:async()=>englishIntl.useTranslations('auth')},
  '@/i18n/locales':{resolveLocale},'next/server':{NextResponse},
  '@/lib/auth/initial-profile':{ensureInitialProfile:()=>assert.fail('Join cannot call ordinary signup profile creation'),InitialProfileFailure:class extends Error{}},
  '@/lib/auth/error-codes':errorCodes,'@/lib/auth/first-profile':{firstHandleFailureKey},'@/lib/auth/pending-handle':{pendingHandle},
  '@/lib/supabase/admin':{createAdminClient:()=>({from(table){assert.equal(table,'anonymous_meal_reservations');return {select(){return this;},eq(key,value){assert.equal(key,'user_id');assert.equal(value,id);reads.push(value);return this;},maybeSingle:async()=>({data:owned?{user_id:id}:null,error:null})};}})},
  '@supabase/ssr':{createServerClient:(_url,_key,options)=>({auth:{exchangeCodeForSession:async()=>{options.cookies.setAll([{name:'issued-session',value:'preserved'}]);return {error:null};},getUser:async()=>({data:{user:missingUser?null:{id,is_anonymous:false,email_confirmed_at:'now',user_metadata:{pending_handle:' chosen '}}},error:identityError})}})},
 };
 vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/app/auth/callback/route.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,URL,process:{env:{NEXT_PUBLIC_SUPABASE_URL:'https://fixture.invalid',NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:'synthetic-publishable'}},require:name=>{assert.ok(deps[name],name);return deps[name];}});
 const request=new NextRequest('https://noexcusesfoodapp.tech/auth/callback?code=synthetic&flow=anonymous-join',{headers:{cookie:'lang=en'+(expected?'; mfa-anonymous-join='+expected:'')}});
 return {reads,attributions,run:()=>exports.GET(request)};
}
test('verified join callback retains issued cookies, checks own meal receipt and opens explicit password form',async()=>{
 const f=fixture(),response=await f.run();assert.deepEqual(f.attributions,[]);assert.equal(new URL(response.headers.get('location')).pathname,'/join');assert.deepEqual(f.reads,[id]);
 assert.equal(response.cookies.get('issued-session')?.value,'preserved');assert.equal(response.cookies.get('mfa-anonymous-join')?.value,'');
});
test('cross-device callback without temporary cookie still requires the verified same-account meal receipt',async()=>{
 const f=fixture({expected:null}),response=await f.run();assert.equal(new URL(response.headers.get('location')).pathname,'/join');assert.deepEqual(f.reads,[id]);
});
test('identity mismatch preserves browser Auth; same-ID receipt failure retains the exchanged session',async()=>{
 for(const args of [{expected:'different'},{owned:false}]){
  const f=fixture(args),response=await f.run(),url=new URL(response.headers.get('location'));
  assert.equal(url.pathname,'/join');assert.equal(url.searchParams.get('error'),'identity');
  if(args.expected==='different'){assert.deepEqual(f.reads,[]);assert.equal(response.cookies.get('issued-session'),undefined);assert.equal(response.cookies.get('mfa-anonymous-join'),undefined);}
  else assert.equal(response.cookies.get('issued-session')?.value,'preserved');
 }
});

test('unverified expected join identity preserves original browser Auth and pending cookie',async()=>{
 for(const args of [{identityError:{status:503}},{missingUser:true},{expected:'different',identityError:{status:503}}]){
  const f=fixture(args),response=await f.run();
  assert.deepEqual(f.reads,[]);
  assert.equal(response.cookies.get('issued-session'),undefined);
  assert.equal(response.cookies.get('mfa-anonymous-join'),undefined);
 }
});
