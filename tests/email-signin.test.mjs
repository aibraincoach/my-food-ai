import * as errorCodes from '../src/lib/auth/error-codes.ts';
import * as sharedReturn from '../src/lib/auth/shared-return.ts';
import {englishIntl,englishIntlServer} from './fixtures/english-intl.mjs';
import test from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';import ts from 'typescript';import {readFileSync}from'node:fs';
function action(error){const exports={},calls=[];const deps={'@/lib/auth/error-codes':errorCodes,'@/lib/auth/shared-return':sharedReturn,'next-intl':englishIntl,'next-intl/server':englishIntlServer,'next/navigation':{redirect:url=>{throw Object.assign(Error('redirect'),{url});}},'@/lib/supabase/server':{createClient:async()=>({auth:{signInWithPassword:async values=>{calls.push(values);return{error};}}})},'@/lib/supabase/admin':{},'@/lib/auth/end-session':{}};vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/lib/auth/actions.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,require:name=>deps[name]});return{calls,run:()=>exports.signIn(new FormData())};}
test('wrong credentials give the exact neutral banner offering the now-working reset route',async()=>{const f=action({code:'invalid_credentials',message:'Invalid login credentials'});await assert.rejects(f.run(),e=>{const u=new URL(e.url,'https://app.invalid');assert.equal(u.pathname,'/welcome');assert.equal(u.searchParams.get('error'),'credentialsMismatch');return true;});assert.equal(f.calls.length,1);});
test('email sign-in has its own screen, with reset on the password label and create account below',()=>{
 const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
 const welcome=read('src/app/(auth)/sign-in/page.tsx'),form=read('src/app/(auth)/_components/EmailSignInForm.tsx');
 assert.match(welcome,/<EmailSignInForm/);assert.match(welcome,/t\('signInWithEmail'\)/);
 assert.ok(welcome.indexOf('<EmailSignInForm')<welcome.indexOf("withSharedReturn('/sign-up',returnTo)"));
 assert.doesNotMatch(welcome,/AuthProviders|providersSoon/);
 assert.match(form,/name="email"[^>]*autoComplete="email"/);assert.match(form,/autoComplete="current-password"/);
 assert.match(form,/labelAction=\{<Link href="\/reset-password"/);assert.match(form,/<HCaptcha/);
 assert.doesNotMatch(read('src/app/(auth)/sign-up/page.tsx'),/AuthProviders/);
});
test('old Welcome error addresses reach the single sign-in form without losing the banner',async()=>{
 const exports={},jsx=(type,props)=>({type,props});
 vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/app/(auth)/welcome/page.tsx',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText,{exports,require:name=>name==='@/lib/auth/error-codes'?errorCodes:name==='@/lib/auth/shared-return'?sharedReturn:name==='react/jsx-runtime'?{jsx,jsxs:jsx}:name==='react'?{Suspense:'suspense'}:name==='@/components/social/PublicFrontPage'?{default:'public-feed'}:{redirect:url=>{throw Object.assign(Error('redirect'),{url});}}});
 for(const error of ['credentialsMismatch']){const tree=exports.default({searchParams:Promise.resolve({error})});await assert.rejects(tree.props.children.type(tree.props.children.props),e=>{const u=new URL(e.url,'https://app.invalid');assert.equal(u.pathname,'/sign-in');assert.equal(u.searchParams.get('error'),error);return true;});}
 const tree=exports.default({searchParams:Promise.resolve({})}),result=await tree.props.children.type(tree.props.children.props);assert.equal(result.type,'public-feed');
});

test('auth service failure is visible without raw provider text or retry',async()=>{const f=action({code:'unexpected_failure',message:'PRIVATE provider internals'});await assert.rejects(f.run(),e=>{assert.equal(new URL(e.url,'https://app.invalid').searchParams.get('error'),'signinFailure');return true;});assert.equal(f.calls.length,1);});
