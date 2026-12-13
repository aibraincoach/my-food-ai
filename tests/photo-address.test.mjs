// Local built application + disposable DB only. A public meal photo needs its secret, not sign-in.
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {createClient} from '@supabase/supabase-js';
import {storedPhotoPaths} from '../src/lib/posts/stored-photo-paths.ts';
import {signInTestClient} from '../scripts/lib/session.mjs';
const checked=result=>{assert.ifError(result.error);return result.data;};
test('a photo address opens only with its secret, and never for a deleted meal',async()=>{
 const origin=process.env.APP_URL;for(const endpoint of [origin,process.env.NEXT_PUBLIC_SUPABASE_URL])assert.ok(['localhost','127.0.0.1','[::1]'].includes(new URL(endpoint).hostname));
 const admin=createClient(process.env.NEXT_PUBLIC_SUPABASE_URL,process.env.SUPABASE_SECRET_KEY,{auth:{persistSession:false}}),{user}=await signInTestClient(2);
 const post=randomUUID(),path=`${user.id}/${post}/0.jpg`;
 const get=async file=>{const response=await fetch(origin+'/p/'+file,{redirect:'manual',signal:AbortSignal.timeout(30000)});await response.arrayBuffer();return response;};
 const refused=async(file,why)=>{const response=await get(file);assert.equal(response.status,404,why);assert.equal(response.headers.get('cache-control'),'no-store',why);};
 try{
  checked(await admin.from('posts').insert({id:post,user_id:user.id,caption:'Photo address fixture',visibility:'only_me',eaten_at:new Date().toISOString(),status:'ready',analysis_initialized_at:new Date().toISOString()}));
  const original=await readFile(new URL('../scripts/fixtures/plate2.jpg',import.meta.url));
  checked(await admin.storage.from('media').upload(path,original,{contentType:'image/jpeg',upsert:false}));
  const photo=checked(await admin.from('post_media').insert({post_id:post,storage_path:path,position:0,width:390,height:390,kind:'photo'}).select('id,photo_secret').single());
  // This secret/visibility fixture has a deliberately benign, byte-bound
  // screening decision. Pending and owner-release behavior is tested separately.
  assert.equal(process.env.MFA_TEST_DISPOSABLE,'1');
  const dbUrl=new URL(process.env.TEST_SQL_DATABASE_URL);assert.ok(['localhost','127.0.0.1','[::1]'].includes(dbUrl.hostname));
  const safe=spawnSync('psql',['-XqAt','-v','ON_ERROR_STOP=1'],{input:`set statement_timeout='5s';set lock_timeout='1s';update public.post_photo_screens set verdict='none',source_sha256='${createHash('sha256').update(original).digest('hex')}',decided_at=clock_timestamp()where media_id='${photo.id}'and post_id='${post}';`,encoding:'utf8',timeout:8000,env:{PATH:process.env.PATH,PGHOST:dbUrl.hostname,PGPORT:dbUrl.port,PGDATABASE:dbUrl.pathname.slice(1),PGUSER:decodeURIComponent(dbUrl.username),PGPASSWORD:decodeURIComponent(dbUrl.password),PGCONNECT_TIMEOUT:'3'}});
  assert.ifError(safe.error);assert.equal(safe.status,0,safe.stderr);
  assert.match(photo.photo_secret,/^[0-9a-f]{32}$/,'the migration gives every photo a secret');
  const good=`${photo.id}_${photo.photo_secret}_v2_640.webp`;
  await refused(good,'the correct secret cannot expose an only-me meal');
  checked(await admin.from('posts').update({visibility:'everyone'}).eq('id',post));
  await refused(`${photo.id}_${photo.photo_secret}_640.webp`,'retired version cannot bypass the current route');
  const open=await get(good);assert.equal(open.status,200,'the right secret opens the photo without sign-in');assert.equal(open.headers.get('content-type'),'image/webp');assert.equal(open.headers.get('cache-control'),'no-store');
  const meal=checked(await admin.from('posts').select('share_code').eq('id',post).single());
  for(const page of ['/social/'+post,'/m/'+meal.share_code]){
   const response=await fetch(origin+page,{signal:AbortSignal.timeout(30000)});assert.equal(response.status,200,'meal/share page loads');const html=await response.text();
   for(const key of ['og:image','twitter:image']){
    const tag=[...html.matchAll(/<meta\b[^>]*>/g)].map(match=>match[0]).find(tag=>tag.includes(`="${key}"`));assert.ok(tag,`${page} includes ${key}`);
    const address=tag.match(/content="([^"]+)"/)?.[1];assert.ok(address);
    const image=new URL(address);assert.equal(image.origin,origin,'local preview uses the configured app origin');assert.match(image.pathname,/_v2_1200\.webp$/);
    const preview=await fetch(image,{signal:AbortSignal.timeout(30000)});assert.equal(preview.status,200,`${page} ${key} image loads`);assert.equal(preview.headers.get('content-type'),'image/webp');await preview.arrayBuffer();
   }
  }
  await refused(`${photo.id}_${'0'.repeat(32)}_v2_640.webp`,'a wrong secret is refused');
  await refused(`${photo.id}_${photo.photo_secret}_v2_700.webp`,'a width that is not offered is refused');
  await refused(good+'?x=1','an address with a query is refused');
  await refused(`${randomUUID()}_${photo.photo_secret}_v2_640.webp`,'the secret opens no other photo');
  checked(await admin.from('posts').update({deleted_at:new Date().toISOString()}).eq('id',post));
  await refused(good,'a deleted meal\'s photo is refused');
 }finally{await admin.storage.from('media').remove([path,...storedPhotoPaths(path)]);checked(await admin.from('posts').delete().eq('id',post));}
});
