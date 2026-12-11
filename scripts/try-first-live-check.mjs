// Team-operated, staged live check. Authoring this file performs no live action.
import fs from 'node:fs';import crypto from 'node:crypto';import assert from 'node:assert/strict';
import {createServerClient} from '@supabase/ssr';import {createClient} from '@supabase/supabase-js';import {attachCDP} from './lib/cdp.mjs';
const origin='https://noexcusesfoodapp.tech';
export function teamCheckEmail(value,teamMailbox){if(typeof value!=='string')return false;if(/^try-first-[0-9a-f-]{36}@noexcusesfoodapp\.tech$/.test(value))return true;const match=/^([^@+]+)\+try-first-([0-9a-f-]{36})@([^@]+)$/.exec(value);return Boolean(match&&typeof teamMailbox==='string'&&`${match[1]}@${match[3]}`.toLowerCase()===teamMailbox.toLowerCase());}
export function ownedNewIdentity(user,record,converted=false){return Boolean(user&&user.id===record.userId&&Date.parse(user.created_at)>=Date.parse(record.started)&&(!converted||user.is_anonymous===false&&user.email_confirmed_at&&user.email?.toLowerCase()===record.email));}
async function main(){
 const phase=process.argv[2],file=process.env.TRY_FIRST_RECEIPT,endpoint=process.env.TRY_FIRST_CDP;
 assert.ok(['start','capture','later','verify','delete-own'].includes(phase));assert.ok(file?.startsWith('/')&&endpoint,'Private absolute receipt and isolated CDP endpoint required');
 const url=new URL(endpoint);assert.ok(url.protocol==='http:'&&url.hostname==='127.0.0.1'&&!url.username&&!url.password,'Owned loopback CDP only');
 const project=process.env.NEXT_PUBLIC_SUPABASE_URL;assert.equal(crypto.createHash('sha256').update(new URL(project).origin).digest('hex'),'a6273ab909def7103e453d4ff46628b5c7acd8549240c51d61e9fea2efd27690','Exact live project required');
 const safeFetch=(input,init={})=>fetch(input,{...init,signal:AbortSignal.timeout(8000)});
 const targets=await(await safeFetch(endpoint+'/json/list')).json(),pages=targets.filter(t=>t.type==='page');assert.equal(pages.length,1,'Dedicated new team browser: exactly one page required');
 const target=pages[0],browser=await attachCDP(endpoint);let record=phase==='start'?null:JSON.parse(fs.readFileSync(file));
 const save=()=>fs.writeFileSync(file,JSON.stringify(record,null,2)+'\n',{mode:0o600});
 try{
  if(phase==='start'){
   assert.equal(target.url,'about:blank','Start only in a fresh owned browser');assert.ok(!fs.existsSync(file),'Fresh private receipt required');
   const email=process.env.TRY_FIRST_TEAM_EMAIL;assert.ok(teamCheckEmail(email,process.env.TEST_USER2_EMAIL),'Unique own-domain or configured TEAMTESTACCOUNT2 mailbox alias required');
   const settings=await(await safeFetch(project+'/auth/v1/settings',{headers:{apikey:process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY}})).json();assert.equal(settings.anonymous_users,true,'RT toggle prerequisite; no fallback or settings mutation');
   const cookies=(await browser.send('Network.getCookies',{urls:[origin]})).cookies;assert.ok(!cookies.some(c=>c.name.startsWith('sb-')),'No existing authenticated account may be adopted');
   record={started:new Date().toISOString(),targetId:target.id,email,anonymousSetting:true};fs.writeFileSync(file,JSON.stringify(record,null,2)+'\n',{mode:0o600,flag:'wx'});
   await browser.send('Page.navigate',{url:origin+'/welcome'});console.log('Fresh team browser ready. Complete existing CAPTCHA/Get started, log text coffee, and open the ready result. Then run capture.');return;
  }
  assert.equal(record.targetId,target.id,'Same dedicated browser required');assert.equal(new URL(target.url).origin,origin,'App origin required');
  const jar=(await browser.send('Network.getCookies',{urls:[origin]})).cookies;
  const db=createServerClient(project,process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,{global:{fetch:safeFetch},cookies:{getAll:()=>jar.map(({name,value})=>({name,value})),setAll:()=>{}}});
  const result=await db.auth.getUser();assert.ifError(result.error);const user=result.data.user;
  if(phase==='capture'){
   assert.ok(!record.userId&&!record.captureAttempted,'Capture is once only');assert.ok(user?.is_anonymous===true&&Date.parse(user.created_at)>=Date.parse(record.started),'Only newly created anonymous identity');
   const path=new URL(target.url).pathname,postId=path.match(/^\/posts\/([0-9a-f-]{36})$/)?.[1];assert.ok(postId,'Open the actual ready meal result');
   const meal=await db.from('posts').select('id,user_id,status,caption,visibility').eq('id',postId).eq('user_id',user.id).single();assert.ifError(meal.error);assert.equal(meal.data.status,'ready');assert.equal(meal.data.visibility,'only_me');assert.match(meal.data.caption??'',/^coffee$/i);
   record={...record,userId:user.id,postId,createdAt:user.created_at,captured:true};save();console.log('Anonymous coffee result and ownership captured. Test Later retains this meal, reopen result, Save your meal, create the specified team account, confirm email and complete existing verified password recovery. Before conversion, run later to verify retained anonymous ownership; then complete Save/account/recovery and run verify.');return;
  }
  if(phase==='later'){assert.ok(record.captured&&ownedNewIdentity(user,record)&&user.is_anonymous===true,'Same anonymous UID after Later required');const kept=await db.from('posts').select('user_id,status,visibility').eq('id',record.postId).single();assert.ifError(kept.error);assert.equal(kept.data.user_id,record.userId);assert.equal(kept.data.status,'ready');assert.equal(kept.data.visibility,'only_me');record.laterVerified=true;save();console.log('Later retained the same ready private meal and anonymous UID. Reopen the result and continue Save/account confirmation/recovery.');return;}
  assert.ok(record.captured&&record.laterVerified&&ownedNewIdentity(user,record,true),'Converted same newly created UID/email after Later verification required');
  const meal=await db.from('posts').select('id,user_id,visibility').eq('id',record.postId).single();assert.ifError(meal.error);assert.equal(meal.data.user_id,record.userId);assert.equal(meal.data.visibility,'only_me');
  if(phase==='verify'){
   assert.ok(process.env.TRY_FIRST_TEAM_PASSWORD,'Team supplies its own chosen password; never saved in receipt');
   const fresh=createClient(project,process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,{auth:{persistSession:false,autoRefreshToken:false},global:{fetch:safeFetch}});const signed=await fresh.auth.signInWithPassword({email:record.email,password:process.env.TRY_FIRST_TEAM_PASSWORD});assert.ifError(signed.error);assert.ok(ownedNewIdentity(signed.data.user,record,true));await fresh.auth.signOut({scope:'local'});
   record.verified=true;record.verifiedAt=new Date().toISOString();save();console.log('Same UID, private meal retention and chosen-password sign-in verified. delete-own is the explicit final phase.');return;
  }
  assert.ok(record.verified&&!record.deleteAttempted&&teamCheckEmail(record.email,process.env.TEST_USER2_EMAIL),'Only verified own test may be deleted once');
  const admin=createClient(project,process.env.SUPABASE_SECRET_KEY,{auth:{persistSession:false,autoRefreshToken:false},global:{fetch:safeFetch}});const identity=await admin.auth.admin.getUserById(record.userId);assert.ifError(identity.error);assert.ok(ownedNewIdentity(identity.data.user,record,true));
  const owned=await admin.from('posts').select('id').eq('user_id',record.userId);assert.ifError(owned.error);assert.equal(owned.data.length,1);assert.equal(owned.data[0].id,record.postId,'Never adopt additional owner data');
  const media=await admin.from('post_media').select('storage_path').eq('post_id',record.postId);assert.ifError(media.error);assert.ok(media.data.length<=16);const paths=media.data.map(m=>m.storage_path);assert.ok(paths.every(p=>typeof p==='string'&&p.startsWith(record.userId+'/'+record.postId+'/')&&!p.split('/').includes('..')));
  record.deleteAttempted=true;record.deleteStarted=new Date().toISOString();save();
  if(paths.length){const removed=await admin.storage.from('media').remove(paths);assert.ifError(removed.error);}
  const removed=await admin.auth.admin.deleteUser(record.userId);assert.ifError(removed.error);
  const gone=await admin.auth.admin.getUserById(record.userId);assert.ok(gone.error&&gone.error.status===404);const posts=await admin.from('posts').select('id').eq('user_id',record.userId);assert.ifError(posts.error);assert.equal(posts.data.length,0);record.deleted=true;save();console.log('Only the newly created own test identity and its meal removed.');
 }finally{browser.close();}
}
if(process.argv[1]===new URL(import.meta.url).pathname)main().catch(()=>{console.error('Live check stopped. Inspect private receipt; never repeat an uncertain deletion.');process.exitCode=1;});
