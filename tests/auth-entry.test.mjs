// #1738: one page to sign in or create an account, through the real action, form and page.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {createTranslator} from 'next-intl';
import {authActions} from './fixtures/auth-actions.mjs';
import {withSharedReturn} from '../src/lib/auth/shared-return.ts';
import * as returns from '../src/lib/auth/shared-return.ts';
import * as errorCodes from '../src/lib/auth/error-codes.ts';
import * as steps from '../src/lib/auth/entry-steps.ts';
import * as valid from '../src/lib/auth/valid-email.ts';
const read=path=>fs.readFileSync(new URL('../'+path,import.meta.url),'utf8');
const EMAIL='person@example.com';
const clean=result=>assert.doesNotMatch(JSON.stringify(result),/PRIVATE|SECRET|already|exists/i);

test('the step after the email is the same for every email and asks the service nothing',async()=>{
 const one=authActions(),two=authActions({error:{code:'invalid_credentials'}});
 assert.deepEqual((await one.press('email')).state,{step:'password',next:'password',email:EMAIL,error:null});
 assert.deepEqual((await two.press('email')).state,{step:'password',next:'password',email:EMAIL,error:null});
 assert.deepEqual((await one.press('email',{next:'create'})).state,{step:'create',next:'create',email:EMAIL,error:null});
 for(const email of ['','mika','mika@','@example.com','a b@example.com'])assert.deepEqual((await one.press('email',{email})).state,{step:'email',next:'password',email:email.trim(),error:'validEmail'},email);
 assert.deepEqual([...one.calls,...two.calls],[]);
});
test('moves between the steps keep the email and send nothing',async()=>{
 const f=authActions();
 for(const [move,values,wanted] of [['change',{},['email','password',EMAIL]],['to-create',{},['create','create',EMAIL]],['to-password',{next:'create'},['password','password',EMAIL]],['to-password',{next:'create',email:'mika@'},['email','password','']],['to-create',{email:''},['create','create','']]]){
  const {state}=await f.press(move,values);assert.deepEqual([state.step,state.next,state.email,state.error],[...wanted,null],move);
 }
 assert.deepEqual(f.calls,[]);
});
for(const [error,wanted] of [[{code:'invalid_credentials'},'credentialsMismatch'],[{code:'email_not_confirmed'},'confirmEmail'],[{code:'over_request_rate_limit'},'tooManyAttempts'],[{status:429},'tooManyAttempts'],[{code:'captcha_failed'},'checkFailure'],[{status:0},'unreachable'],[{status:503},'unreachable'],[{code:'other'},'signinFailure']])test(`a refused sign-in says ${wanted} (${JSON.stringify(error)}) and stays on the password`,async()=>{
 const f=authActions({error:{message:'SECRET service text',...error}}),result=await f.press('password');
 assert.deepEqual(result.state,{step:'password',next:'password',email:EMAIL,error:wanted});clean([result,f.logs]);
 assert.equal(f.calls.length,1,'one try, no silent repeat');assert.equal(f.jar.size,0);assert.deepEqual(f.attributions,[]);
});
for(const [error,wanted] of [[{code:'weak_password'},'weakPassword'],[{code:'email_address_invalid'},'validEmail'],[{code:'over_email_send_rate_limit'},'tooManyAttempts'],[{code:'captcha_failed'},'checkFailure'],[{status:503},'unreachable'],[{code:'user_already_exists',message:'User already registered SECRET'},'signupFailure'],[{code:'unexpected'},'signupFailure']])test(`a refused new account says ${wanted} (${error.code??error.status}) and keeps the email`,async()=>{
 const f=authActions({error:{message:'SECRET service text',...error}}),result=await f.press('create');
 assert.deepEqual(result.state,{step:'create',next:'create',email:EMAIL,error:wanted});clean(result);assert.doesNotMatch(JSON.stringify(f.logs),/PRIVATE|SECRET/);assert.equal(f.jar.size,0);
});
test('no answer from the service is said as such at both steps',async()=>{
 for(const [step,name] of [['password','signIn'],['create','signUp']]){const f=authActions({throws:name}),{state}=await f.press(step);assert.equal(state.error,'unreachable');assert.equal(state.email,EMAIL);clean(state);}
});
test('a wrong email or a short password is refused before the service is asked',async()=>{
 const f=authActions();
 assert.equal((await f.press('create',{email:'mika@'})).state.error,'validEmail');
 assert.equal((await f.press('create',{password:'1234567'})).state.error,'passwordLength');
 assert.deepEqual(f.calls,[]);
 assert.equal((await f.press('create',{password:'12345678'})).url,'/choose-handle?new=1');
});
test('a new account goes on to its handle, with the trusted way back and the bot check\'s answer',async()=>{
 for(const origin of ['https://noexcusesfoodapp.tech','https://my-food-ai-ten.vercel.app']){
  const f=authActions({origin}),result=await f.press('create',{'h-captcha-response':' token ',returnTo:'/people/alice'});
  assert.equal(result.url,withSharedReturn('/choose-handle?new=1','/people/alice'));
  assert.deepEqual(JSON.parse(JSON.stringify(f.called('signUp')[0][1])),{email:EMAIL,password:'PRIVATE-password',options:{emailRedirectTo:withSharedReturn(origin+'/auth/callback','/people/alice'),captchaToken:'token'}});
 }
 for(const origin of [null,'http://app.invalid','https://evil.invalid/path','https://user:secret@evil.invalid','null']){
  const f=authActions({origin}),result=await f.press('create');assert.equal(result.state.error,'openAppForEmail');assert.equal(result.state.email,EMAIL);assert.deepEqual(f.calls,[]);clean(result);
 }
});
for(const user of [{id:'existing',identities:[]},{id:'new-unconfirmed',identities:[{provider:'email'}]}])test('no session: neutral next step, nothing written, nothing remembered: '+user.id,async()=>{
 const f=authActions({user,session:null}),result=await f.press('create');assert.equal(result.state.error,'confirmOrSignIn');clean(result);assert.deepEqual(f.calls.map(call=>call[0]),['signUp']);assert.equal(f.jar.size,0);
});
for(const [name,options] of [['mismatched session',{session:{user:{id:'other'}}}],['verification error',{verifyError:{message:'PRIVATE'}}],['verification missing user',{verified:null}],['different verified user',{verified:{id:'other'}}],['verification throws',{throws:'getUser'}]])test(name+' ends the session on this device and goes no further',async()=>{
 const f=authActions(options),result=await f.press('create');assert.equal(result.state.error,'signupFailure');clean([result,f.logs]);
 assert.deepEqual(JSON.parse(JSON.stringify(f.called('signOut'))),[['signOut',{scope:'local'}]]);assert.equal(f.jar.size,0);assert.deepEqual(f.attributions,[]);
});
test('a session that cannot be ended is an error, never a success',()=>assert.rejects(authActions({verified:null,signOutError:{message:'x'}}).press('create'),/could not be ended/));
test('the account code never deletes an account',()=>{const root=new URL('../src/lib/auth/',import.meta.url);for(const file of fs.readdirSync(root).filter(name=>name.endsWith('.ts')))assert.doesNotMatch(fs.readFileSync(new URL(file,root),'utf8'),/deleteUser/);});

test('no email is left on the browser after signing in or creating an account: the next person must not see it',async()=>{
 for(const step of ['password','create']){const f=authActions();assert.ok((await f.press(step)).url);assert.equal(f.jar.size,0);assert.equal(await f.go(f.actions.signOut),'/welcome');assert.equal(f.jar.size,0);}
});

const profiles=({read=null,write=null}={})=>{const writes=[];return {writes,from:table=>{assert.equal(table,'profiles');return {select:()=>({eq:(column,id)=>{assert.deepEqual([column,id],['id','verified']);return {maybeSingle:async()=>({data:null,error:read})};}}),insert:async row=>{writes.push(row);if(write instanceof Error)throw write;return {error:write};}};}};};
test('choosing a handle writes the verified person once and goes on to people to follow',async()=>{
 const db=profiles(),f=authActions({db});assert.equal(await f.go(()=>f.actions.chooseHandle(f.form({handle:'chosen',user_id:'forged',returnTo:'/people/alice'}))),withSharedReturn('/follow-people','/people/alice'));
 assert.deepEqual(JSON.parse(JSON.stringify(db.writes)),[{id:'verified',handle:'chosen'}]);assert.deepEqual(f.attributions,['verified']);
});
for(const [name,options,error] of [['taken',{write:{code:'23505',message:'PRIVATE'}},'takenHandle'],['refused',{write:{code:'23503',message:'PRIVATE'}},'handleFailure'],['broken',{write:Error('PRIVATE')},'handleFailure'],['unread',{read:{code:'PRIVATE'}},'handleFailure']])test(`a ${name} handle keeps the account, its session and what was typed`,async()=>{
 const f=authActions({db:profiles(options)}),url=new URL(await f.go(()=>f.actions.chooseHandle(f.form({handle:'chosen',returnTo:'/people/alice'}))),'https://app.invalid');
 assert.equal(url.pathname,'/choose-handle');assert.equal(url.searchParams.get('handle'),'chosen');assert.equal(url.searchParams.get('error'),error);assert.equal(url.searchParams.get('returnTo'),'/people/alice');
 assert.doesNotMatch(url.href,/PRIVATE/);assert.deepEqual(f.calls.map(call=>call[0]),['getUser']);assert.deepEqual(f.attributions,[]);
});

// The page and its form as a person gets them.
const jsx=(type,props)=>({type,props});
const nodes=tree=>!tree||typeof tree!=='object'?[]:Array.isArray(tree)?tree.flatMap(nodes):[tree,...nodes(tree.props?.children),...nodes(tree.props?.action)];
const words=tree=>tree==null||typeof tree==='boolean'?'':Array.isArray(tree)?tree.map(words).join(' '):typeof tree==='object'?words(tree.props?.children):String(tree);
function entry({locale='en',enter=async()=>undefined}={}){
 const messages=JSON.parse(read(`messages/${locale}.json`)),translate=namespace=>createTranslator({locale,messages,namespace,onError:error=>{throw error;}}),REDIRECT=Symbol('redirect'),slots=[],exports={};let cursor=0;
 const modules={
  'react/jsx-runtime':{jsx,jsxs:jsx,Fragment:'fragment'},
  react:{useActionState:(_action,initial)=>[initial,'post'],useEffect(){},useRef:value=>slots[cursor++]??=({current:value}),useState:value=>{const i=cursor++;if(!(i in slots))slots[i]=value;return [slots[i],next=>{slots[i]=next;}];},useTransition:()=>[false,run=>{run().catch(thrown=>{if(thrown!==REDIRECT)throw thrown;});}]},
  'next-intl':{useTranslations:translate},'next/link':{default:'a'},'next/navigation':{unstable_rethrow:thrown=>{if(thrown===REDIRECT)throw thrown;}},
  '@/lib/auth/actions':{enter},'@/lib/auth/error-codes':errorCodes,'@/lib/auth/valid-email':valid,'@/lib/auth/entry-steps':steps,
  '@/components/HCaptcha':{default:'captcha',HCaptchaPreload:'captcha-preload'},'@/components/ui/ActionButton':{ActionButton:'button'},'@/components/ui/Icon':{Icon:'icon'},
  './AuthField':{AuthField:'field'},'./AuthPieces':{AuthErrorBanner:'alert',AuthHeader:'heading'},'@/lib/auth/typed-email':{keepTypedEmail(){}},
 };
 vm.runInNewContext(ts.transpileModule(read('src/app/(auth)/_components/EntryForm.tsx'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText,{exports,require:name=>{assert.ok(name in modules,name);return modules[name];},FormData:class{constructor(values){this.values=values;}get(name){return this.values?.[name]??null;}}});
 const initial={step:'email',next:'password',email:'',error:null},props={initial,busyLabel:'busy'};
 const draw=(extra={})=>{cursor=0;const all=nodes(exports.default({...props,...extra}));return {all,main:all.find(node=>node.type==='form'&&node.props.onSubmit),alerts:all.filter(node=>node.type==='alert')};};
 return {REDIRECT,messages:messages.auth,draw,fresh:()=>{slots.length=0;},submit:async(values,extra)=>{draw(extra).main.props.onSubmit({preventDefault(){},currentTarget:values});await new Promise(resolve=>setTimeout(resolve,0));}};
}
for(const locale of ['en','ja'])test(locale+': each step has its own fields, one main button, and no provider that does not work',()=>{
 const f=entry({locale}),t=f.messages;
 for(const [step,title,button,fields,links] of [['email','entryTitle','continue',['email'],[]],['password','welcome','signIn',['password'],['forgotPassword','createAnAccount']],['create','createYourAccount','createAccount',['email','password'],['signIn']]]){
  f.fresh();const {all,main}=f.draw({initial:{step,next:step==='create'?'create':'password',email:step==='email'?'':EMAIL,error:null}}),buttons=nodes(main).filter(node=>node.type==='button');
  assert.equal(all.find(node=>node.type==='heading').props.title,t[title]);assert.equal(buttons.length,1);assert.equal(words(buttons[0]),t[button]);assert.equal(buttons[0].props.type,'submit');assert.equal(buttons[0].props.busyLabel,'busy');
  assert.deepEqual(all.filter(node=>node.type==='field').map(node=>node.props.name),fields);
  for(const link of links)assert.ok(all.some(node=>['a','button'].includes(node.type)&&words(node)===t[link]),link);
  assert.doesNotMatch(words(all),/Coming soon|近日公開|Apple|Google|Facebook|LINE/);
  // Before the scripts load the form posts by itself, to the same action.
  assert.equal(main.props.action,'post');assert.equal(all.some(node=>node.type==='captcha'),step!=='email');
  const password=all.find(node=>node.props?.name==='password');if(password){assert.equal(password.props.autoComplete,step==='create'?'new-password':'current-password');assert.equal(password.props.defaultValue,undefined);}
  if(step==='password')assert.equal(all.find(node=>node.type==='a').props.href,'/reset-password');
 }
});
test('every form carries the validated way back',()=>{
 for(const step of ['email','password','create']){
  const f=entry(),{all}=f.draw({initial:{step,next:'password',email:EMAIL,error:null},returnTo:'/people/alice'});
  for(const form of all.filter(node=>node.type==='form'))assert.ok(nodes(form).some(node=>node.props?.name==='returnTo'&&node.props.value==='/people/alice'),step);
 }
});
test('an error is said once: beside its field, or above the form',()=>{
 for(const error of errorCodes.AUTH_ERRORS)for(const step of ['password','create']){
  const f=entry(),{all,alerts}=f.draw({initial:{step,next:step,email:EMAIL,error}}),inside=all.filter(node=>node.type==='field'&&node.props.error);
  if(step==='create')assert.equal(alerts.length+inside.length,1,error);
  assert.equal(alerts.some(alert=>alert.props.action),error==='unreachable',error);
 }
});
test('the form stays locked through a redirect, however it settles, and only an answer unlocks it',async()=>{
 let calls=0,outcome;const f=entry({enter:async()=>{calls++;return outcome();}}),initial={step:'password',next:'password',email:EMAIL,error:null},twice=async()=>{f.fresh();calls=0;await f.submit({}, {initial});await f.submit({}, {initial});};
 outcome=()=>undefined;await twice();assert.equal(calls,1);assert.equal(f.draw({initial}).alerts.length,0);
 outcome=()=>{throw f.REDIRECT;};await twice();assert.equal(calls,1);assert.equal(f.draw({initial}).alerts.length,0);
 outcome=()=>({...initial,error:'credentialsMismatch'});await twice();assert.equal(calls,2);assert.equal(words(f.draw({initial}).alerts),f.messages.credentialsMismatch);
 outcome=()=>{throw Error('network');};await twice();assert.equal(calls,2);assert.equal(words(f.draw({initial}).alerts),f.messages.unreachable);
});
for(const [file,next] of [['sign-in','password'],['sign-up','create']])test(`${file} opens the one page, with ${next} after the email`,async()=>{
 const load=(path,deps)=>{const exports={};vm.runInNewContext(ts.transpileModule(read(path),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText,{exports,require:name=>{assert.ok(name in deps,name);return deps[name];}});return exports;};
 const run=async(query,kept=null)=>{const {EntryPage}=load('src/app/(auth)/_components/EntryPage.tsx',{'react/jsx-runtime':{jsx,jsxs:jsx},'next-intl/server':{getTranslations:async()=>key=>key},'next/server':{connection:async()=>{}},'@/lib/auth/shared-return':returns,'@/lib/auth/error-codes':errorCodes,'@/lib/auth/entry-answer':{keptEntryAnswer:async()=>kept},'./AuthShell':{AuthShell:'shell'},'./AuthLegal':{AuthLegal:'legal'},'./EntryForm':{default:'entry'}});
  const page=load(`src/app/(auth)/${file}/page.tsx`,{'react/jsx-runtime':{jsx,jsxs:jsx},react:{Suspense:'suspense'},'../_components/EntryPage':{EntryPage}}).default({searchParams:Promise.resolve(query)}),inner=page.props.children;
  return nodes(await inner.type(inner.props)).find(node=>node.type==='entry').props;};
 const plain=await run({returnTo:'//evil.invalid',error:'made up'});assert.deepEqual(JSON.parse(JSON.stringify(plain.initial)),{step:'email',next,email:'',error:null});assert.equal(plain.returnTo,null);
 assert.equal((await run({returnTo:'/first-meal'})).returnTo,'/first-meal');
 const failed=await run({error:'signinFailure'});assert.deepEqual([failed.initial.step,failed.initial.email,failed.initial.error],['email','','signinFailure']);
 const kept={step:'create',next:'create',email:EMAIL,error:'weakPassword'};assert.equal((await run({answered:'1'},kept)).initial,kept);assert.equal((await run({},kept)).initial.step,'email','an old answer is not shown on a new visit');
});
test('a form sent before the scripts loaded is answered by the page it came from, and the password is kept nowhere',async()=>{
 const early=authActions({scripts:false,error:{code:'invalid_credentials'}}),kept=()=>{const {value,options}=early.jar.get('mfa-entry-answer');assert.equal(options.httpOnly,true);assert.equal(options.secure,true);assert.ok(options.maxAge<=300);return JSON.parse(value);};
 assert.deepEqual(await early.press('email',{email:'mika@',next:'password',returnTo:'/first-meal'}),{url:'/sign-in?returnTo=%2Ffirst-meal&answered=1'});assert.deepEqual(kept(),{step:'email',next:'password',email:'mika@',error:'validEmail'});
 assert.deepEqual(await early.press('password'),{url:'/sign-in?answered=1'});assert.deepEqual(kept(),{step:'password',next:'password',email:'person@example.com',error:'credentialsMismatch'});
 assert.deepEqual(await early.press('email',{next:'create'}),{url:'/sign-up?answered=1'});assert.equal(kept().step,'create');
 assert.doesNotMatch(JSON.stringify([...early.jar])+JSON.stringify(early.logs),/PRIVATE/);
 assert.equal(await early.go(early.actions.signOut),'/welcome');assert.deepEqual([early.jar.get('mfa-entry-answer').value,early.jar.get('mfa-entry-answer').options.maxAge],['',0],'signing out leaves no email behind');
 const later=authActions();later.jar.set('mfa-entry-answer',{value:'{}'});assert.equal((await later.press('password')).url,'/');assert.equal(later.jar.get('mfa-entry-answer').options.maxAge,0);
 const clean=authActions();await clean.press('email');assert.equal(clean.jar.size,0,'no cookie is written when there is none');
 assert.equal((await authActions().press('email',{next:'create'})).state.step,'create','with scripts the answer goes to the page itself');
});

test('someone who left before choosing a handle is led back to that step at the next sign-in',async()=>{
 assert.equal((await authActions({profile:null}).press('password')).url,'/choose-handle');
 assert.equal((await authActions({profile:null}).press('password',{returnTo:'/people/alice'})).url,withSharedReturn('/choose-handle','/people/alice'));
 const f=authActions();assert.equal((await f.press('password')).url,'/');assert.deepEqual(f.called('profile'),[['profile','verified']]);
 // Unsure is not no: a failed read never sends someone with a handle to choose one.
 assert.equal((await authActions({profile:null,profileError:{code:'57014'}}).press('password')).url,'/');
 assert.equal((await authActions({throws:'profile'}).press('password')).url,'/');
});
