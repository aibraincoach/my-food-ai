import {authRedirectOrigin} from '../src/lib/auth/redirect-origin.ts';
import {ensureInitialProfile} from '../src/lib/auth/initial-profile.ts';
import {englishIntlServer} from './fixtures/english-intl.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('email-first signup keeps handles on the signed-in recovery form',()=>{
 const signup=read('src/app/(auth)/sign-up/page.tsx')+read('src/app/(auth)/_components/SignUpForm.tsx');
 const choose=read('src/app/(auth)/choose-handle/page.tsx');
 for(const code of [signup,choose]){
  assert.match(code,/align="start"/);
  assert.doesNotMatch(code,/Free while|visible to your account only/);
 }
 assert.match(choose,/t\('handleHelp'\)/);
 assert.match(choose,/error={handleError}/);
 assert.match(choose,/error===t\('takenHandle'\)/);
 assert.match(choose,/action={chooseHandle}/);
 assert.doesNotMatch(signup,/handleError|name="handle"|t\('handleHelp'\)/);
 assert.match(signup,/t\('createYourAccount'\)/);
 assert.match(signup,/t\('createAccount'\)/);
 assert.match(signup,/name="email"/);
 assert.match(signup,/name="password"/);
 assert.doesNotMatch(signup,/AuthProviders/);
});
test('exhausted automatic-handle collisions preserve Auth and open neutral signed-in recovery',async()=>{
 const exports={},deletions=[],writes=[];let reads=0;
 const db={from:table=>{
  assert.equal(table,'profiles');
  return {
   select:columns=>{assert.equal(columns,'id');return {eq:(column,id)=>{
    assert.equal(column,'id');assert.equal(id,'new-local-user');
    return {maybeSingle:async()=>{reads++;return {data:null,error:null};}};
   }};},
   insert:async row=>{writes.push(row);return {error:{code:'23505',message:'PRIVATE unique constraint'}};},
  };
 },auth:{admin:{deleteUser:async id=>{deletions.push(id);return {error:null};}}}};
 const deps={
  'next/headers':{headers:async()=>({get:()=> 'https://noexcusesfoodapp.tech'})},
  '@/lib/brand':{SITE_URL:'https://noexcusesfoodapp.tech'},
  '@/lib/auth/redirect-origin':{authRedirectOrigin},
  '@/lib/auth/initial-profile':{ensureInitialProfile},
  'next-intl/server':englishIntlServer,
  'next/navigation':{redirect:url=>{throw Object.assign(Error('redirect'),{url});}},
  '@/lib/supabase/server':{createClient:async()=>({auth:{
   signUp:async()=>({data:{user:{id:'new-local-user'},session:{user:{id:'new-local-user'}}},error:null}),
   getUser:async()=>({data:{user:{id:'new-local-user'}},error:null}),
  }})},
  '@/lib/supabase/admin':{createAdminClient:()=>db},
  '@/lib/auth/end-session':{},
 };
 vm.runInNewContext(ts.transpileModule(read('src/lib/auth/actions.ts'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,console:{error(){}},require:n=>{assert.ok(n in deps,n);return deps[n];}});
 const form=new FormData();form.set('handle','taken');
 await assert.rejects(exports.signUp({},form),e=>{
  const url=new URL(e.url,'https://noexcusesfoodapp.tech');
  assert.equal(url.pathname,'/choose-handle');
  assert.equal(url.searchParams.get('error'),"We couldn't finish creating your account. Try again.");
  assert.doesNotMatch(url.href,/PRIVATE|taken/);return true;
 });
 assert.equal(writes.length,3);assert.equal(reads,4);
 for(const row of writes){assert.equal(row.id,'new-local-user');assert.match(row.handle,/^member_[a-f0-9]{32}$/);}
 assert.equal(new Set(writes.map(row=>row.handle)).size,3);
 assert.deepEqual(deletions,[]);
});
