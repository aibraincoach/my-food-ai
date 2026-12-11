// Authored real HTTP/DB gate. Run only after owned built-app/stack startup.
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {createClient} from '@supabase/supabase-js';
import {signInAsTestUser,signInTestClient} from '../scripts/lib/session.mjs';
import {listFixtureObjects} from './fake-meta/storage-cleanup.mjs';
const checked=result=>{assert.ifError(result.error);return result.data;};

test('actual creation HTTP follows cookie/Accept-Language, ignores caller/shell locale, retains creation locale and uses copier locale',{timeout:60000},async()=>{
 assert.equal(process.env.MFA_TEST_DISPOSABLE,'1');assert.equal(process.env.ALLOW_SHARED_DB_TESTS,'1','Explicit owned fixture-worker lease admission required');
 for(const key of ['APP_URL','NEXT_PUBLIC_SUPABASE_URL','SUPABASE_DB_URL'])assert.ok(process.env[key]&&['127.0.0.1','localhost','[::1]'].includes(new URL(process.env[key]).hostname),'Owned local built-app and disposable database required');
 const origin=process.env.APP_URL,db=createClient(process.env.NEXT_PUBLIC_SUPABASE_URL,process.env.SUPABASE_SECRET_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
 const {user}=await signInTestClient(2),auth=(await signInAsTestUser(2)).split(';').filter(part=>!/^\s*lang=/.test(part)).join(';');
 const posts=[],operations=[],drafts=[],paths=[],saved=[];const lease='author-locale-http-'+randomUUID();let held=false;
 const hour=new Date();hour.setUTCMinutes(0,0,0);const bucket=hour.toISOString();
 const cap=checked(await db.from('user_call_hits').select('*').eq('user_id',user.id).eq('route','post').eq('hour',bucket));
 const postLocale=async id=>checked(await db.from('posts').select('author_locale').eq('id',id).eq('user_id',user.id).single()).author_locale;
 const send=(path,body,{lang,accept,shell='ja',method='POST'}={})=>fetch(origin+path,{method,headers:{'Content-Type':'application/json',Cookie:auth+(lang===undefined?'':'; lang='+encodeURIComponent(lang)),...(accept===undefined?{}:{'Accept-Language':accept}),'x-mfa-shell-locale':shell},body:JSON.stringify(body),signal:AbortSignal.timeout(10000)});
 try{
  assert.equal(checked(await db.rpc('try_acquire_worker_lease',{p_holder:lease,ttl_seconds:120})),true,'Owned fixture slot must be idle; no wait beside another worker');held=true;
  checked(await db.from('user_call_hits').upsert({user_id:user.id,route:'post',hour:bucket,hits:0},{onConflict:'user_id,route,hour'}));
  for(const [lang,accept,shell,bodyLocale,expected]of [['ja','en','en','en','ja'],['en','ja','ja','ja','en'],['invalid','ja-JP;q=0.9,en;q=0.1','en','en','ja'],[undefined,'en;q=1,ja;q=0.1','ja','ja','en'],[undefined,'ja-JP','en','en','ja'],[undefined,undefined,'ja','ja','en']]){
   const operation_id=randomUUID();operations.push(operation_id);
   const body={operation_id,owner_id:user.id,tile:0,ml:250,time_zone:'UTC',eaten_at:new Date().toISOString(),author_locale:bodyLocale,p_author_locale:bodyLocale};
   const response=await send('/api/intake/post',body,{lang,accept,shell}),result=await response.json();assert.equal(response.status,201,JSON.stringify(result));posts.push(result.post_id);
   assert.equal(await postLocale(result.post_id),expected);
   const retry=await send('/api/intake/post',body,{lang:expected==='ja'?'en':'ja',accept:expected==='ja'?'en':'ja'}),retried=await retry.json();assert.equal(retry.status,201,JSON.stringify(retried));assert.equal(retried.post_id,result.post_id);assert.equal(await postLocale(result.post_id),expected,'retry never rewrites original author');
   const changed=await db.from('posts').update({author_locale:expected==='ja'?'en':'ja'}).eq('id',result.post_id);assert.ok(changed.error);assert.equal(changed.error.message,'Author locale is immutable');assert.equal(await postLocale(result.post_id),expected);
  }
  const source=posts[0];assert.equal(await postLocale(source),'ja');
  const sourceNutrition=checked(await db.from('current_post_items').select('name,portion_grams,item_nutrition(*)').eq('post_id',source));
  const saveResponse=await send('/api/saved',{post_id:source},{lang:'ja'}),snapshot=await saveResponse.json();assert.equal(saveResponse.status,200,JSON.stringify(snapshot));saved.push(snapshot.id);
  for(const path of [`/api/posts/${source}/log-again`,`/api/saved/${snapshot.id}/log`]){
   const operation_id=randomUUID();operations.push(operation_id);const body={operation_id,owner_id:user.id,eaten_at:new Date().toISOString(),time_zone:'UTC',author_locale:'ja'};
   const response=await send(path,body,{lang:'en',accept:'ja'}),result=await response.json();assert.equal(response.status,200,JSON.stringify(result));posts.push(result.postId);assert.equal(await postLocale(result.postId),'en','copy uses copying request, not source author');
   const copyNutrition=checked(await db.from('current_post_items').select('name,portion_grams,item_nutrition(*)').eq('post_id',result.postId));
   const facts=rows=>rows.map(row=>({name:row.name,grams:row.portion_grams,nutrition:(Array.isArray(row.item_nutrition)?row.item_nutrition:[row.item_nutrition]).map(({post_item_id,...nutrition})=>{void post_item_id;return nutrition;})}));
   assert.deepEqual(facts(copyNutrition),facts(sourceNutrition),'copy preserves trusted nutrition');
   const retry=await send(path,body,{lang:'ja',accept:'ja'}),retried=await retry.json();assert.equal(retry.status,200,JSON.stringify(retried));assert.equal(retried.postId,result.postId);assert.equal(await postLocale(result.postId),'en');
  }
  const operation_id=randomUUID();drafts.push(operation_id);const body={operation_id,caption:'Owned author locale photo fixture',capture_intent:'photo',shots:[{position:0,width:10,height:10}],eaten_at:new Date().toISOString(),time_zone:'UTC',author_locale:'en',save_as_meal:false};
  const reserve=await send('/api/posts',body,{lang:'ja',accept:'en',shell:'en'}),reservation=await reserve.json();assert.equal(reserve.status,200,JSON.stringify(reservation));assert.equal(reservation.postId,operation_id);assert.equal(checked(await db.from('post_upload_drafts').select('author_locale').eq('id',operation_id).single()).author_locale,'ja');
  const renewed=await send('/api/posts',body,{lang:'en',accept:'en'});assert.equal(renewed.status,200);
  const jpeg=await readFile(new URL('../scripts/fixtures/plate1.jpg',import.meta.url));
  for(const upload of reservation.uploads){paths.push(upload.originalPath,upload.feedPath);for(const target of [upload.originalSignedUrl,upload.feedSignedUrl]){assert.equal(new URL(target).origin,new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).origin);const put=await fetch(target,{method:'PUT',headers:{'Content-Type':'image/jpeg'},body:jpeg,signal:AbortSignal.timeout(10000)});assert.equal(put.ok,true,await put.text());}}
  const publish=await send('/api/posts',{postId:operation_id,author_locale:'en'},{lang:'en',accept:'en',method:'PUT'}),published=await publish.json();assert.equal(publish.status,200,JSON.stringify(published));posts.push(operation_id);assert.equal(await postLocale(operation_id),'ja','publication retains original reservation author');
 }finally{try{if(held){
  if(posts.length)checked(await db.from('jobs').delete().in('post_id',posts));
  const objects=new Set(paths);for(const id of new Set([...posts,...drafts]))for(const path of await listFixtureObjects(db.storage.from('media'),user.id+'/'+id))objects.add(path);
  if(objects.size)checked(await db.storage.from('media').remove([...objects]));
  if(saved.length)checked(await db.from('saved_meals').delete().in('id',saved).eq('user_id',user.id));
  if(posts.length){checked(await db.from('saved_meals').delete().in('source_post_id',posts).eq('user_id',user.id));checked(await db.from('jobs').delete().in('post_id',posts));checked(await db.from('posts').delete().in('id',posts).eq('user_id',user.id));}
  for(const id of drafts){checked(await db.from('jobs').delete().contains('payload',{deleted_post_id:id}));checked(await db.from('post_upload_drafts').delete().eq('id',id).eq('user_id',user.id));}
  for(const table of ['drink_post_operations','copy_post_operations'])if(operations.length)checked(await db.from(table).delete().in('operation_id',operations).eq('user_id',user.id));
  checked(await db.from('user_call_hits').delete().eq('user_id',user.id).eq('route','post').eq('hour',bucket));if(cap.length)checked(await db.from('user_call_hits').upsert(cap,{onConflict:'user_id,route,hour'}));
 }}finally{if(held)checked(await db.rpc('release_worker_lease',{p_holder:lease}));}}
});
