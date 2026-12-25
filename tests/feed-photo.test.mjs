import * as cancellationModule from '../src/lib/cancellation.ts';
import * as photoAccess from '../src/lib/media/photo-access.ts';
import * as mediaStore from '../src/lib/media/store/supabase-server.ts';
// node --import tsx --test tests/feed-photo.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import sharp from 'sharp';
import * as photo from '../src/lib/posts/feed-photo.ts';
import {smallFeedPhotoUrl} from '../src/lib/posts/feed-photo-url.ts';
import {createClient} from '@supabase/supabase-js';
import {getFeed,toFeedPost} from '../src/lib/posts/feed.ts';

const owner='11111111-1111-4111-8111-111111111111',post='22222222-2222-4222-8222-222222222222',media='33333333-3333-4333-8333-333333333333';
const path=`${owner}/${post}/0.jpg`;
const ownerToken='h.'+Buffer.from(JSON.stringify({sub:owner})).toString('base64url')+'.s';
test('camera, staged pack and copied photos use identity URLs; a meal without media retains its live card data',async()=>{
 let signs=0;
 const db={from(){return {select(){return this;},eq(){return this;},async maybeSingle(){return {data:null,error:null};}};},rpc(){return {async abortSignal(){return {data:null,error:null};}};},storage:{from(){return {async createSignedUrl(){signs++;throw Error('photo signing must not run');}};}}};
 const row={id:post,user_id:owner,status:'ready',caption:'Meal',created_at:'2026-11-25T00:00:00Z',eaten_at:'2026-11-25T00:00:00Z'};
 const items=[{id:'item',name:'Rice',calories:180,portion_grams:150}];
 const known={items,revisionBefore:null,profile:{handle:'fixture',avatar_media_id:null}};
 for(const storage_path of [path,`${owner}/staged/pack/0.jpg`,`${owner}/source-post/copied.jpg`]){
  const result=await toFeedPost(db,row,'UTC',{...known,media:[{id:media,storage_path,kind:'photo',not_eaten:false}]});
  assert.equal(result.photoUrl,smallFeedPhotoUrl(owner,post,media));assert.equal(result.mediaUnavailable,false);assert.deepEqual(result.items,items);
 }
 const noPhoto=await toFeedPost(db,row,'UTC',{...known,media:[]});
 assert.equal(noPhoto.photoUrl,null);assert.deepEqual(noPhoto.slides,[{url:'',kind:'card'}]);assert.deepEqual(noPhoto.items,items);assert.equal(noPhoto.status,'ready');assert.equal(noPhoto.mediaUnavailable,false);assert.equal(signs,0);
});
const routeSource=readFileSync(new URL('../src/app/api/media/feed/[owner]/[post]/[media]/[variant]/route.ts',import.meta.url),'utf8');
const compiled=ts.transpileModule(routeSource,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
function route({user={id:owner},row={storage_path:path,kind:'photo'},authThrows=false,transform=photo.resizeSharpPhoto,sourceFetch}={}) {
 const filters=[],calls={auth:0,select:0,fetch:0,sign:0,transformError:null};
 const query={select(){calls.select++;return this;},eq(k,v){filters.push([k,v]);return this;},async maybeSingle(){return {data:row,error:null};}};
 const db={auth:{async getUser(){calls.auth++;if(authThrows)throw Error('private diagnostic');return {data:{user},error:null};},async getSession(){if(authThrows)throw Error('private diagnostic');return {data:{session:user?{access_token:ownerToken,user}:null}};}},from(){return query;},storage:{from(){return {async createSignedUrl(){calls.sign++;return {data:{signedUrl:'https://storage.example/storage/v1/object/sign/media/owned'},error:null};}};}}};
 const exports={};
 vm.runInNewContext(compiled,{exports,require(name){if(name==='next/server')return{after:()=>{}};
  if(name==='@/lib/cancellation')return cancellationModule;
  if(name==='@/lib/media/photo-access')return photoAccess;
  if(name==='@/lib/supabase/server')return{createClient:async()=>db};
  if(name==='@/lib/posts/feed-photo')return photo;
  if(name==='@/lib/posts/stored-photo')return{storedSharpPhoto:async(_db,original,width,headers,signal)=>{
   const release=await photo.waitForFeedPhoto(signal);
   try{calls.fetch++;const response=await sourceFetch(new URL('/storage/v1/object/authenticated/media/'+original,'https://storage.example'),{headers,signal,redirect:'error'});return await transform(await photo.readFeedSource(response,photo.MAX_ORIGINAL_SOURCE_BYTES),width);}
   catch(error){calls.transformError=error.message;throw error;}finally{release();}
  }};
  throw Error(name);
 },Response,Request,URL,AbortSignal,Uint8Array,process:{env:{NEXT_PUBLIC_SUPABASE_URL:'https://storage.example',NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:'offline'}}});
 return{get:async(params={owner,post,media},search='',requestHeaders={})=>exports.GET(new Request(`https://app.example${smallFeedPhotoUrl(owner,post,media)}${search}`,{headers:requestHeaders}),{params:Promise.resolve({...params,variant:'sharp-v2-1080.webp'})}),calls,filters};
}

test('route rejects invalid, signed-out, cross-owner, deleted and foreign-path media before storage',async()=>{
 for(const [setup,params,search,status] of [
  [{},{owner:'bad',post,media},'',404], [{},{owner,post,media},'?q=1',404],
  [{user:null},{owner,post,media},'',401], [{user:{id:post}},{owner,post,media},'',404],
  [{row:null},{owner,post,media},'',404], [{row:{storage_path:`${post}/${post}/0.jpg`,kind:'photo'}},{owner,post,media},'',404],
  [{row:{storage_path:path,kind:'card'}},{owner,post,media},'',404], [{authThrows:true},{owner,post,media},'',503],
 ]) {
  const r=route(setup),response=await r.get(params,search);
  assert.equal(response.status,status);assert.equal(r.calls.fetch,0);assert.equal(r.calls.sign,0);
  assert.equal(response.headers.get('cache-control'),'private, no-store');assert.equal(response.headers.get('vary'),'Cookie');
 }
});

test('authorized route binds both media and post, uses fixed storage origin and emits a small private WebP',async()=>{
 const source=await sharp({create:{width:1080,height:1080,channels:3,background:'#a44c32'}}).jpeg().toBuffer();
 const r=route({sourceFetch:async(url,init)=>{assert.equal(url.origin,'https://storage.example');assert.equal(url.pathname,`/storage/v1/object/authenticated/media/${owner}/${post}/0.jpg`);assert.equal(init.redirect,'error');assert.equal(init.headers.Authorization,'Bearer '+ownerToken);return new Response(source);}});
 const response=await r.get(),body=Buffer.from(await response.arrayBuffer());
 assert.equal(response.status,200);assert.equal(response.headers.get('vary'),'Cookie');assert.equal(response.headers.get('cache-control'),'private, max-age=31536000, immutable');assert.equal(response.headers.get('content-type'),'image/webp');assert.equal(response.headers.get('x-content-type-options'),'nosniff');
 assert.deepEqual(r.filters,[['id',media],['post_id',post]]);assert.equal(r.calls.fetch,1);assert.equal(r.calls.sign,0);
 const info=await sharp(body).metadata();assert.equal(info.width,1080);assert.equal(info.height,1080);assert.ok(body.length<=600_000);
});

test('transform and download failures are visible and never cache alternate bytes or redirect',async()=>{
 const source=await sharp({create:{width:16,height:16,channels:3,background:'#fff'}}).jpeg().toBuffer();
 for(const setup of [{sourceFetch:async()=>new Response(source),transform:async()=>{throw Error('native failure');}},{sourceFetch:async()=>{throw Error('timeout');}}]){
  const r=route(setup),response=await r.get();assert.equal(response.status,503);assert.equal(response.headers.get('cache-control'),'private, no-store');assert.equal(response.headers.get('location'),null);assert.equal(response.headers.get('etag'),null);assert.equal(response.headers.get('content-type'),'application/json');assert.equal(r.calls.sign,0);assert.equal(r.calls.select,1);
 }
});

test('stream byte and decoded pixel limits are enforced; owner paths cannot traverse',async()=>{
 assert.equal(photo.feedPhotoPath(`${owner}/${post}/../x.jpg`,owner,post),null);
 assert.equal(photo.feedPhotoPath(`other/${post}/0.jpg`,owner,post),null);
 assert.equal(photo.feedPhotoPath(`${owner}/${post}/0.jpg`,owner,post),`${owner}/${post}/0.feed.jpg`);
 assert.equal(photo.feedPhotoPath(`${owner}/${post}/abc.jpg`,owner,post),null);
 const generation='40000000-0000-4000-8000-000000000001';
 assert.equal(photo.feedPhotoPath(`${owner}/${post}/photos/${generation}/0.jpg`,owner,post),`${owner}/${post}/photos/${generation}/0.feed.jpg`);
 assert.equal(photo.feedPhotoPath(`${owner}/${post}/photos/../0.jpg`,owner,post),null);
 assert.equal(smallFeedPhotoUrl(owner,post,'../x'),null);
 await assert.rejects(photo.readFeedSource(new Response(new Uint8Array(4),{headers:{'content-length':String(photo.MAX_FEED_SOURCE_BYTES+1)}})),/large/);
 await assert.rejects(photo.readFeedSource(new Response(new ReadableStream({start(c){c.enqueue(new Uint8Array(photo.MAX_FEED_SOURCE_BYTES));c.enqueue(new Uint8Array(1));c.close();}}))),/large/);
 await assert.rejects(photo.readFeedSource(new Response('not JPEG')),/JPEG/);
 const oversized=await sharp({create:{width:5000,height:4000,channels:3,background:'#fff'}}).jpeg().toBuffer();
 await assert.rejects(photo.resizeSharpPhoto(oversized,640),/pixel limit/i);
});

test('native work is limited to four concurrent requests and release is idempotent',()=>{
 const releases=Array.from({length:4},()=>photo.reserveFeedPhoto());
 try {assert.ok(releases.every(Boolean));assert.equal(photo.reserveFeedPhoto(),null);releases[0]();releases[0]();const slot=photo.reserveFeedPhoto();assert.ok(slot);assert.equal(photo.reserveFeedPhoto(),null);slot();}
 finally {releases.forEach(release=>release?.());}
});

test('every batch slide uses immutable owner-scoped private identities',async()=>{
 const nextPost='44444444-4444-4444-8444-444444444444',nextMedia='55555555-5555-4555-8555-555555555555';
 const rows=[post,nextPost].map((id,index)=>({id,user_id:owner,status:'queued',caption:'Meal',created_at:'2026-11-03T01:00:00Z',eaten_at:`2026-11-0${3-index}T01:00:00Z`}));
 const pictures=[{id:media,post_id:post,storage_path:path,kind:'photo',position:0},{id:nextMedia,post_id:nextPost,storage_path:`${owner}/${nextPost}/0.jpg`,kind:'photo',position:0}];
 let signed=0;
 const db=createClient('https://fixture.invalid','offline',{global:{fetch:async(input,init)=>{
  const url=new URL(input instanceof Request?input.url:String(input));
  if(url.pathname.endsWith('/posts'))return Response.json(url.searchParams.get('select').includes('post_media')?[{...rows[0],post_media:[pictures[0]]}]:rows);
  if(url.pathname.endsWith('/post_media'))return Response.json(pictures);
  if(url.pathname.endsWith('/saved_meals'))return Response.json([]);
  if(url.pathname.includes('/object/sign/media')){
   signed++;const body=JSON.parse(init.body);assert.deepEqual(body.paths,[`${owner}/${nextPost}/0.jpg`]);
   return Response.json(body.paths.map(path=>({path,signedURL:`/object/sign/media/${path}?token=offline`})));
  }
  throw Error('Unexpected read '+url.pathname);
 }}});
 const page=await getFeed(db,owner,null,'UTC',6,{summaries:false});
 assert.equal(page.posts[0].photoUrl,smallFeedPhotoUrl(owner,post,media));
 assert.equal(page.posts[1].photoUrl,smallFeedPhotoUrl(owner,nextPost,nextMedia));assert.equal(signed,0);
});


test('matching ETag revalidates ownership before 304 without varying immutable identity on refreshed cookies',async()=>{
 const r=route({sourceFetch:async()=>{throw Error('Conditional read must not fetch Storage');}});
 const response=await r.get({owner,post,media},'',{'If-None-Match':`"${media}-sharp-v2-1080.webp"`});
 assert.equal(response.status,304);assert.equal(response.headers.get('etag'),`"${media}-sharp-v2-1080.webp"`);
 assert.equal(response.headers.get('vary'),'Cookie');assert.equal(response.headers.get('cache-control'),'private, max-age=31536000, immutable');
 assert.equal(r.calls.auth,0);assert.equal(r.calls.select,1);assert.equal(r.calls.fetch,0);assert.equal(r.calls.sign,0);
 const unsigned=route({user:null});const denied=await unsigned.get({owner,post,media},'',{'If-None-Match':`"${media}-sharp-v2-1080.webp"`});
 assert.equal(denied.status,401);assert.equal(denied.headers.get('cache-control'),'private, no-store');
});

test('the current shared1080 identity preserves ownership and revalidation',async()=>{
 const source=await sharp({create:{width:1200,height:900,channels:3,background:'#a44c32'}}).jpeg().toBuffer();
 const r=route({sourceFetch:async()=>new Response(source)}),response=await r.get();
 assert.equal(response.status,200,r.calls.transformError??'v2 photo route must succeed before decoding its image');
 assert.equal(response.headers.get('content-type'),'image/webp');
 const info=await sharp(Buffer.from(await response.arrayBuffer())).metadata();
 assert.equal(info.width,1080);assert.equal(info.height,810);
 assert.equal(response.headers.get('etag'),`"${media}-sharp-v2-1080.webp"`);assert.match(smallFeedPhotoUrl(owner,post,media),/\/sharp-v2-1080\.webp$/);
 const conditional=await r.get({owner,post,media},'',{'If-None-Match':`"${media}-sharp-v2-1080.webp"`});assert.equal(conditional.status,304);assert.equal(r.calls.select,2);assert.equal(r.calls.fetch,1);
 const denied=await route({user:{id:post}}).get();assert.equal(denied.status,404);
});

test('a wide thin source is bounded by the current horizontal1080 recipe',async()=>{
 const source=await sharp({create:{width:1920,height:64,channels:3,background:'#a44c32'}}).jpeg().toBuffer();
 const r=route({sourceFetch:async()=>new Response(source)}),response=await r.get();
 assert.equal(response.status,200,r.calls.transformError??'the boundary photo route must succeed before decoding its image');
 assert.equal(response.headers.get('content-type'),'image/webp');
 const info=await sharp(Buffer.from(await response.arrayBuffer())).metadata();
 assert.equal(info.width,1080);assert.equal(info.height,36);
});

test('an overloaded transform slot returns visible no-store failure without a signed original',async()=>{
 const releases=[];let release;while((release=photo.reserveFeedPhoto()))releases.push(release);
 try{const r=route(),response=await r.get();assert.equal(response.status,503);assert.equal(response.headers.get('cache-control'),'private, no-store');assert.equal(response.headers.get('location'),null);assert.equal(response.headers.get('etag'),null);assert.equal(r.calls.sign,0);assert.equal(r.calls.fetch,0);}finally{for(const done of releases)done();}
});
