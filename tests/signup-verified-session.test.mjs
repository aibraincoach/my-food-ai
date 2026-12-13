import {chosenHandleModules} from './fixtures/chosen-handle-modules.mjs';
import {ensureInitialProfile} from '../src/lib/auth/initial-profile.ts';
import {authRedirectOrigin} from '../src/lib/auth/redirect-origin.ts';
import {pendingHandle} from '../src/lib/auth/pending-handle.ts';
import {englishIntl,englishIntlServer} from './fixtures/english-intl.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import ts from 'typescript';
import {readFileSync,readdirSync} from 'node:fs';
const generic="We couldn't finish creating your account. Try again.";
const nextStep='If you received a confirmation email, confirm your account, then sign in. Otherwise, sign in.';
function fixture({user={id:'new'},session={user:{id:'new'}},verified={id:'new'},verifyError=null,throws=false,profileError=null}={}) {
 const inserts=[],ends=[],checks=[],exports={};
 const auth={signUp:async()=>({data:{user,session},error:null}),getUser:async()=>{checks.push(1);if(throws)throw Error('private');return{data:{user:verified},error:verifyError}},signOut:async()=>{ends.push(1);return{error:null}}};
 const deps={'@/lib/brand':{SITE_URL:'https://noexcusesfoodapp.tech'},'@/lib/auth/redirect-origin':{authRedirectOrigin},'@/lib/auth/initial-profile':{ensureInitialProfile},'@/lib/auth/pending-handle':{pendingHandle},'next/headers':{headers:async()=>({get:()=> 'https://noexcusesfoodapp.tech'})},'next-intl':englishIntl,'next-intl/server':englishIntlServer,'next/navigation':{redirect:url=>{throw Object.assign(Error('redirect'),{url})}},'@/lib/supabase/server':{createClient:async()=>({auth})},'@/lib/supabase/admin':{createAdminClient:()=>({from:()=>({select:()=>({eq:()=>({maybeSingle:async()=>({data:null,error:null})})}),insert:async row=>{inserts.push(row);return{error:profileError}}})})},'@/lib/auth/end-session':{endCurrentSession:async a=>a.signOut({scope:'local'})}};
 vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/lib/auth/actions.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,require:n=>chosenHandleModules[n]??deps[n]});
 const form=new FormData();form.set('email','person@example.com');form.set('handle','chosen');form.set('password','private-password');
 return{inserts,ends,checks,run:()=>exports.signUp({},form)};
}
for(const shape of [{id:'existing',identities:[]},{id:'new-unconfirmed',identities:[{provider:'email'}]}])test('no session never inserts: '+shape.id,async()=>{const h=fixture({user:shape,session:null});const r=await h.run();assert.equal(r.error,nextStep);assert.equal(r.email,'person@example.com');assert.equal(r.handle,'chosen');assert.equal(r.handleError,null);assert.deepEqual(h.inserts,[]);assert.deepEqual(h.checks,[]);assert.deepEqual(h.ends,[]);assert.doesNotMatch(JSON.stringify(r),/password|already|exists/);});
for(const [name,config] of [['mismatched session',{session:{user:{id:'other'}}}],['verification error',{verifyError:{message:'private'}}],['verification missing user',{verified:null}],['different verified user',{verified:{id:'other'}}],['verification throws',{throws:true}]])test(name+' ends session without inserting',async()=>{const h=fixture(config);const r=await h.run();assert.equal(r.error,generic);assert.deepEqual(h.inserts,[]);assert.deepEqual(h.ends,[1]);assert.doesNotMatch(JSON.stringify(r),/private|already|exists/);});
test('verified matching session inserts exactly once for the verified id',async()=>{const h=fixture();await assert.rejects(h.run(),e=>e.url==='/follow-people');assert.equal(h.checks.length,1);assert.equal(h.inserts.length,1);assert.equal(h.inserts[0].id,'new');assert.equal(h.inserts[0].handle,'chosen');assert.deepEqual(h.ends,[]);});
test('verified chosen-handle collision keeps session and returns to the typed handle',async()=>{const h=fixture({profileError:{code:'23505'}});await assert.rejects(h.run(),e=>e.url==='/choose-handle?handle=chosen&error='+encodeURIComponent('That handle is taken. Choose another.'));assert.equal(h.inserts.length,1);assert.deepEqual(h.ends,[]);});
test('Auth code contains no automatic account deletion',()=>{const root=new URL('../src/lib/auth/',import.meta.url);for(const file of readdirSync(root).filter(n=>n.endsWith('.ts')))assert.doesNotMatch(readFileSync(new URL(file,root),'utf8'),/deleteUser/);});
