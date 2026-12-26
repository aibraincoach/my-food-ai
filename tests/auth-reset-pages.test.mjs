// #1738: the reset pages. What was typed stays in this tab, and "your password was changed" is only said when it was.
import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import vm from 'node:vm';import ts from 'typescript';
import {NextRequest,NextResponse} from 'next/server.js';
const read=file=>fs.readFileSync(new URL('../'+file,import.meta.url),'utf8');
function tab(){const store=new Map();globalThis.sessionStorage={getItem:key=>store.get(key)??null,setItem:(key,value)=>store.set(key,String(value)),removeItem:key=>store.delete(key)};return store;}
test('the saved mark is told once, not after a failed save, and not a minute later',async t=>{
 const {markPasswordSaved,forgetPasswordSaved,takePasswordSaved}=await import('../src/lib/auth/password-saved.ts');tab();t.mock.timers.enable({apis:['Date'],now:1_800_000_000_000});
 assert.equal(takePasswordSaved(),false);markPasswordSaved();assert.equal(takePasswordSaved(),true);assert.equal(takePasswordSaved(),false);
 markPasswordSaved();forgetPasswordSaved();assert.equal(takePasswordSaved(),false);markPasswordSaved();t.mock.timers.tick(60_001);assert.equal(takePasswordSaved(),false);
});
test('the typed email is offered in this tab for ten minutes and taken once',async t=>{
 const {keepTypedEmail,typedEmail,takeTypedEmail}=await import('../src/lib/auth/typed-email.ts');const store=tab();t.mock.timers.enable({apis:['Date'],now:1_800_000_000_000});
 assert.equal(typedEmail(),'');keepTypedEmail('mika@example.com');assert.equal(typedEmail(),'mika@example.com');assert.equal(takeTypedEmail(),'mika@example.com');assert.equal(takeTypedEmail(),'');
 keepTypedEmail('mika@example.com');t.mock.timers.tick(600_001);assert.equal(typedEmail(),'');store.set('mfa-typed-email','junk');assert.equal(typedEmail(),'');
});
test('the answer cookie goes with the next page that is served, and a sent form keeps its own',async()=>{
 const name=read('src/lib/auth/entry-answer.ts').match(/const NAME='([^']+)'/)[1],exports={},code=ts.transpileModule(read('src/middleware.ts'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 vm.runInNewContext(code,{exports,Headers,URL,process:{env:{NODE_ENV:'production'}},require:from=>from==='next/server'?{NextResponse}:from==='@/i18n/locales'?{isLocale:()=>false}:{}});
 const served=async(path,{method='GET',cookie=name+'=x'}={})=>(await exports.middleware(new NextRequest('https://app.invalid'+path,{method,headers:{cookie}}))).headers;
 const headers=await served('/sign-in?answered=1');assert.match(headers.get('set-cookie'),new RegExp('^'+name+'=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax; Secure$'));assert.equal(headers.get('x-middleware-set-cookie'),null,'the page itself can still read it');
 assert.match((await served('/welcome')).get('set-cookie'),/Max-Age=0/,'an answer nobody saw goes too');
 assert.equal((await served('/sign-in',{cookie:'other=1'})).get('set-cookie'),null);assert.equal((await served('/sign-in?answered=1',{method:'POST'})).get('set-cookie'),null);
});
test('an address that is empty and one that is wrong are told apart, under the field',()=>{
 const action=read('src/lib/auth/password-reset.ts');assert.match(action,/if\(!email\)fail\('\/reset-password','enterEmail'\)/);assert.match(action,/fail\('\/reset-password','validEmail'\)/);
 for(const file of ['reset-password','new-password'])assert.match(read(`src/app/(auth)/${file}/page.tsx`),/message&&!inField\?<AuthErrorBanner>/);
});
test('the server never repeats the address, so its answer says nothing about an account',()=>{
 const page=read('src/app/(auth)/reset-password/page.tsx');assert.doesNotMatch(page,/searchParams[^;]*email/);assert.match(page,/<ResetSent\/>/);assert.match(read('src/lib/auth/password-reset.ts'),/redirect\('\/reset-password\?sent=1'\)/);
 for(const locale of ['en','ja'])assert.match(JSON.parse(read(`messages/${locale}.json`)).auth.resetSentTo,/<b>\{email\}<\/b>/);
});
test('someone whose email was just confirmed and who has no handle yet is not told of a mistake',()=>{assert.match(read('src/app/auth/callback/route.ts'),/!handle \? '\/choose-handle\?new=1'/);});
