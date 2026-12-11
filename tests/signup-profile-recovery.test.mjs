import {chosenHandleModules} from './fixtures/chosen-handle-modules.mjs';
import {pendingHandle} from '../src/lib/auth/pending-handle.ts';
import {createTranslator} from 'use-intl/core';
import {resolveLocale} from '../src/i18n/locales.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import ts from 'typescript';
import {readFileSync} from 'node:fs';
import {NextRequest, NextResponse} from 'next/server.js';
import {ensureInitialProfile} from '../src/lib/auth/initial-profile.ts';

const authMessages=Object.fromEntries(['en','ja'].map(locale=>[locale,JSON.parse(readFileSync(new URL('../messages/'+locale+'.json',import.meta.url),'utf8'))]));
const user = {id: '10000000-0000-4000-8000-000000000001',user_metadata:{pending_handle:'chosen'}};
const compile = path => ts.transpileModule(readFileSync(new URL('../' + path, import.meta.url), 'utf8'), {
  compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022},
}).outputText;
function profileFixture(failure = null, existing = false) {
  const writes = [], reads = [];
  const db = {from(table) {
    assert.equal(table, 'profiles');
    return {
      select(columns) {
        assert.equal(columns, 'id');
        return {eq(key, id) {
          assert.equal(key, 'id'); assert.equal(id, user.id);
          return {async maybeSingle() {
            reads.push(id);
            return {data: existing ? {id} : null, error: failure === 'read' ? {code: 'PRIVATE_READ_FAILURE'} : null};
          }};
        }};
      },
      async insert(row) {
        writes.push(row);
        if (failure === 'throw') throw Error('PRIVATE_TRANSPORT_FAILURE');
        return {error: failure === 'collision' ? {code: '23505'} : failure === 'write' ? {code: 'PRIVATE_WRITE_FAILURE'} : null};
      },
    };
  }};
  return {db, reads, writes};
}
function actions(failure, {session = {user}, verified = user} = {}) {
  const profile = profileFixture(failure), ends = [], adminCalls = [];
  const auth = {
    signUp: async () => ({data: {user, session}, error: null}),
    getUser: async () => ({data: {user: verified}, error: null}),
  };
  const dependencies = {
    '@/lib/brand': {SITE_URL: 'https://app.invalid'},
    'next-intl/server': {getTranslations: async () => key => key},
    'next/headers': {headers: async () => ({get: () => 'https://app.invalid'})},
    '@/lib/auth/redirect-origin': {authRedirectOrigin: origin => origin},
    '@/lib/auth/initial-profile': {ensureInitialProfile},
    'next/navigation': {redirect(url) {throw Object.assign(Error('redirect'), {url});}},
    '@/lib/supabase/server': {createClient: async () => ({auth})},
    '@/lib/supabase/admin': {createAdminClient() {adminCalls.push(1); return profile.db;}},
    '@/lib/auth/end-session': {endCurrentSession: async () => {ends.push(1);}},
  };
  const exports = {};
  vm.runInNewContext(compile('src/lib/auth/actions.ts'), {exports, console: {error() {}}, require(name) {
    if(name==='@/lib/auth/pending-handle')return {pendingHandle};assert.ok(name in chosenHandleModules||name in dependencies, name); return chosenHandleModules[name]??dependencies[name];
  }});
  const form = new FormData();
  form.set('handle','chosen'); form.set('email', 'synthetic@example.test'); form.set('password', 'synthetic-password');
  return {...profile, ends, adminCalls, run: () => exports.signUp({}, form)};
}
for (const failure of ['read', 'write', 'throw', 'collision']) test(`verified signup profile ${failure} opens recovery with its session intact`, async () => {
  const fixture = actions(failure);
  await assert.rejects(fixture.run(), error => {
    const destination = new URL(error.url, 'https://app.invalid');
    assert.equal(destination.pathname, '/choose-handle');
    assert.equal(destination.searchParams.get('handle'),'chosen');assert.equal(destination.searchParams.get('error'), failure==='collision'?'takenHandle':'handleFailure');
    assert.doesNotMatch(destination.href, /PRIVATE|password|synthetic@/);
    return true;
  });
  assert.deepEqual(fixture.ends, []);
  if (failure === 'read') assert.equal(fixture.writes.length, 0);
  else assert.equal(fixture.writes.length, 1);
});
test('new verified signup reaches follow onboarding and an unverified session cannot provision a profile', async () => {
  await assert.rejects(actions(null).run(), error => error.url === '/follow-people');
  const mismatch = actions(null, {verified: {id: 'different'}});
  assert.equal((await mismatch.run()).error, 'signupFailure');
  assert.equal(mismatch.adminCalls.length, 0);
  assert.deepEqual(mismatch.ends, [1]);
  const confirmation = actions(null, {session: null});
  assert.equal((await confirmation.run()).error, 'confirmOrSignIn');
  assert.equal(confirmation.adminCalls.length, 0);
});

function callback({failure = null, existing = false, verified = user, identityError = null, exchangeError = null, locale='en'} = {}) {
  const profile = profileFixture(failure,existing), adminCalls = [];
  const dependencies = {
    '@/i18n/locales':{resolveLocale},
    'next-intl/server':{getTranslations:async options=>createTranslator({...options,messages:authMessages[options.locale]})},
    '@/lib/supabase/admin': {createAdminClient() {adminCalls.push(1); return profile.db;}},
    '@/lib/auth/initial-profile': {ensureInitialProfile},
    'next/server': {NextResponse},
    '@supabase/ssr': {createServerClient(_url, _key, {cookies}) {return {auth: {
      async exchangeCodeForSession() {
        cookies.setAll([{name: 'synthetic-session', value: 'fixture', options: {httpOnly: true, path: '/'}}]);
        return {error: exchangeError};
      },
      getUser: async () => ({data: {user: verified}, error: identityError}),
    }};}},
  };
  const exports = {};
  vm.runInNewContext(compile('src/app/auth/callback/route.ts'), {exports, URL, process: {env: {
    NEXT_PUBLIC_SUPABASE_URL: 'https://fixture.invalid', NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'synthetic-public-key',
  }}, require(name) {if(name==='@/lib/auth/pending-handle')return {pendingHandle};assert.ok(name in chosenHandleModules||name in dependencies, name); return chosenHandleModules[name]??dependencies[name];}});
  return {...profile, adminCalls, run: () => exports.GET(new NextRequest('https://app.invalid/auth/callback?code=synthetic-code',{headers:{cookie:'lang='+locale}}))};
}
for (const failure of ['read', 'write', 'throw', 'collision']) test(`callback profile ${failure} preserves exchanged cookies and avoids welcome/sign-in loop`, async () => {
  const fixture = callback({failure}), response = await fixture.run();
  const destination = new URL(response.headers.get('location'));
  assert.equal(destination.pathname, '/choose-handle');
  assert.equal(destination.searchParams.get('error'), authMessages.en.auth[failure==='collision'?'takenHandle':'handleFailure']);assert.equal(destination.searchParams.get('handle'),'chosen');
  assert.equal(response.cookies.get('synthetic-session')?.value, 'fixture');
  assert.doesNotMatch(destination.href, /PRIVATE|synthetic-code/);
});
for (const existing of [false, true]) test(`callback profile success keeps planned destination, existing=${existing}`, async () => {
  const response = await callback({existing}).run();
  assert.equal(new URL(response.headers.get('location')).pathname, existing ? '/' : '/follow-people');
  assert.equal(response.cookies.get('synthetic-session')?.value, 'fixture');
});
for (const shape of [{verified: null}, {identityError: {message: 'PRIVATE'}}]) test('unverified callback identity never enters signed-in profile recovery', async () => {
  const fixture = callback(shape), response = await fixture.run();
  assert.equal(new URL(response.headers.get('location')).pathname, '/welcome');
  assert.equal(fixture.adminCalls.length, 0);
  assert.equal(fixture.writes.length, 0);
});

for(const failure of ['read','write','throw','collision'])test('Japanese callback '+failure+' localizes recovery while keeping verified cookies',async()=>{
 const fixture=callback({failure,locale:'ja'}),response=await fixture.run(),destination=new URL(response.headers.get('location'));
 assert.equal(destination.pathname,'/choose-handle');assert.equal(destination.searchParams.get('error'),authMessages.ja.auth[failure==='collision'?'takenHandle':'handleFailure']);assert.equal(destination.searchParams.get('handle'),'chosen');assert.doesNotMatch(destination.searchParams.get('error'),/Your|account|PRIVATE/);assert.equal(response.cookies.get('synthetic-session')?.value,'fixture');
});
test('Japanese unverified callback stays neutral and cannot provision or enter profile recovery',async()=>{const fixture=callback({verified:null,locale:'ja'}),response=await fixture.run(),destination=new URL(response.headers.get('location'));assert.equal(destination.pathname,'/welcome');assert.equal(destination.searchParams.get('error'),authMessages.ja.auth.signinFailure);assert.equal(fixture.adminCalls.length,0);assert.equal(fixture.writes.length,0);});
