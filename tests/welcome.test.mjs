import test from 'node:test';
import assert from 'node:assert/strict';
import {NextRequest} from 'next/server.js';
import {middleware} from '../src/middleware.ts';
import {readFileSync} from 'node:fs';
test('signed-out protected user pages land on Welcome; admin keeps404 and shell stays anonymous',async()=>{
 const prior={url:process.env.NEXT_PUBLIC_SUPABASE_URL,key:process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,fetch:globalThis.fetch};
 process.env.NEXT_PUBLIC_SUPABASE_URL='https://fixture.invalid';process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY='fixture-public-key';let calls=0;globalThis.fetch=async()=>{calls++;throw Error('anonymous requests need no database read');};
 try{for(const path of ['/search','/days/2026-11-22','/profile','/posts/example','/notifications','/notifications/requests','/people/mom','/people/mom/followers','/choose-handle']){const r=await middleware(new NextRequest('https://app.invalid'+path));assert.equal(r.status,307);assert.equal(new URL(r.headers.get('location')).pathname,'/welcome',path);}const front=await middleware(new NextRequest('https://app.invalid/?lang=ja'));assert.equal(front.status,200);assert.equal(new URL(front.headers.get('x-middleware-rewrite')).pathname,'/welcome');assert.equal(front.headers.get('Cache-Control'),'private, no-store');assert.equal(front.cookies.get('lang').value,'ja');assert.equal((await middleware(new NextRequest('https://app.invalid/admin'))).status,404);assert.equal(calls,0);const {config}=await import('../src/middleware.ts');assert.ok(config.matcher.includes('/shell'));assert.ok(config.matcher.includes('/welcome'));const shell=await middleware(new NextRequest('https://app.invalid/shell?lang=ja'));assert.equal(shell.status,200);assert.equal(shell.headers.get('x-middleware-request-x-mfa-shell-locale'),'ja');assert.equal(calls,0,'anonymous shell makes no Auth or account request');}
 finally{globalThis.fetch=prior.fetch;for(const [key,value]of [['NEXT_PUBLIC_SUPABASE_URL',prior.url],['NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY',prior.key]])if(value===undefined)delete process.env[key];else process.env[key]=value;}
});
test('Welcome renders the public feed while the working email form has its own sign-in route',()=>{
 const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
 const page=read('src/app/(auth)/welcome/page.tsx'),signin=read('src/app/(auth)/sign-in/page.tsx'),front=read('src/components/social/PublicFrontPage.tsx');
 assert.match(page,/<PublicFrontPage/);assert.doesNotMatch(page,/EmailSignInForm|AuthShell|AuthProduct/);
 assert.match(signin,/<EmailSignInForm/);assert.match(signin,/<AuthShell emailFirst>/);
 assert.match(front,/publicIntroTitle/);assert.match(front,/\/sign-in\?lang=/);assert.doesNotMatch(front,/publicGetStarted|publicTitle/);assert.doesNotMatch(front,/AuthProduct|ResultsCard/);
});
test('Japanese public-page choice persists through Round12 signup on an English browser',async()=>{const first=await middleware(new NextRequest('https://app.invalid/welcome?lang=ja',{headers:{'accept-language':'en'}}));assert.equal(first.cookies.get('lang').value,'ja');const signup=await middleware(new NextRequest('https://app.invalid/sign-up?lang=ja',{headers:{'accept-language':'en',cookie:'lang='+first.cookies.get('lang').value}}));assert.equal(signup.headers.get('x-middleware-request-x-mfa-shell-locale'),'ja');assert.equal(signup.cookies.get('lang').value,'ja');});

test('Sample calories agree with its macros and plausible salmon/rice portions',()=>{const product=new URL('../src/app/(auth)/_components/AuthProduct.tsx',import.meta.url);const s=readFileSync(product,'utf8');const values=Object.fromEntries(['calories','protein','carbs','fat'].map(k=>[k,Number(s.match(new RegExp(k+'={([0-9]+)}'))?.[1])]));assert.ok(Object.values(values).every(Number.isFinite));assert.ok(Math.abs(values.calories-(4*values.protein+4*values.carbs+9*values.fat))<=5,'sample energy must agree within rounding');assert.ok(values.protein>=27,'120g salmon alone supplies about27g protein');assert.match(s,/name: t\('salmon'\), grams: 120/);assert.match(s,/name: t\('rice'\), grams: 150/);});
