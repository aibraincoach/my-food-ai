// #1848: the poster always gets the owner photo address for their own meals,
// whatever the audience; other people keep the public address for an Everyone meal.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createClient} from '@supabase/supabase-js';
import {viewerPhotoUrl} from '../src/lib/posts/feed-photo-url.ts';
import {toFeedPost,toFeedPosts} from '../src/lib/posts/feed.ts';
import {getProfileGrid} from '../src/lib/posts/grid.ts';
import {getDays} from '../src/lib/posts/days.ts';
import {getPostDetailCore} from '../src/lib/posts/items.ts';

const owner='11111111-1111-4111-8111-111111111111';
const other='99999999-9999-4999-8999-999999999999';
const postId='22222222-2222-4222-8222-222222222222';
const mediaId='33333333-3333-4333-8333-333333333333';
const secret='a'.repeat(32);
const ownerAddress=`/api/media/feed/${owner}/${postId}/${mediaId}/sharp-v2-1080.webp`;
const publicAddress=`/p/${mediaId}_${secret}_v2_1080.webp`;
const publicAddress640=`/p/${mediaId}_${secret}_v2_640.webp`;

test('the shared helper: the poster gets the owner address for every audience; others get the public address only for Everyone with a secret',()=>{
 assert.equal(viewerPhotoUrl({owner,viewer:owner,post:postId,media:mediaId,audience:'everyone',secret}),ownerAddress);
 assert.equal(viewerPhotoUrl({owner,viewer:owner,post:postId,media:mediaId,audience:'followers',secret}),ownerAddress);
 assert.equal(viewerPhotoUrl({owner,viewer:owner,post:postId,media:mediaId,audience:'only_me',secret}),ownerAddress);
 assert.equal(viewerPhotoUrl({owner,viewer:owner,post:postId,media:mediaId,audience:'everyone',secret,publicWidth:640}),ownerAddress);
 assert.equal(viewerPhotoUrl({owner,viewer:other,post:postId,media:mediaId,audience:'everyone',secret}),publicAddress);
 assert.equal(viewerPhotoUrl({owner,viewer:other,post:postId,media:mediaId,audience:'everyone',secret,publicWidth:640}),publicAddress640);
 assert.equal(viewerPhotoUrl({owner,viewer:other,post:postId,media:mediaId,audience:'followers',secret}),ownerAddress);
 assert.equal(viewerPhotoUrl({owner,viewer:other,post:postId,media:mediaId,audience:'everyone',secret:null}),ownerAddress);
 assert.equal(viewerPhotoUrl({owner,viewer:undefined,post:postId,media:mediaId,audience:'everyone',secret}),publicAddress);
 assert.equal(viewerPhotoUrl({owner,viewer:owner,post:'bad',media:mediaId,audience:'everyone',secret}),null);
});

test('feed: an Everyone meal read as its poster gets the owner address; read as anyone else the public address',async()=>{
 const row={id:postId,user_id:owner,status:'processing',caption:'Meal',created_at:'2026-12-17T00:00:00Z',eaten_at:'2026-12-17T00:00:00Z',visibility:'everyone',share_code:null};
 const db=createClient('https://fixture.invalid','offline',{global:{fetch:async input=>{
  const url=new URL(input instanceof Request?input.url:String(input)),path=url.pathname;
  if(path.endsWith('/post_media'))return Response.json([{id:mediaId,post_id:postId,storage_path:`${owner}/${postId}/0.jpg`,kind:'photo',not_eaten:false,position:0,width:100,height:100,photo_secret:secret}]);
  if(path.endsWith('/profiles'))return Response.json([{id:owner,handle:'poster',avatar_media_id:null}]);
  return Response.json([]);
 }}});
 const [asPoster]=await toFeedPosts(db,[row],'UTC',owner);
 assert.equal(asPoster.photoUrl,ownerAddress,'feed as poster');
 assert.equal(asPoster.slides[0].url,ownerAddress);
 const [asOther]=await toFeedPosts(db,[row],'UTC',other);
 assert.equal(asOther.photoUrl,publicAddress,'feed as another account');
 assert.equal(asOther.slides[0].url,publicAddress);
 const singleAsPoster=await toFeedPost(db,row,'UTC',undefined,owner);
 assert.equal(singleAsPoster.photoUrl,ownerAddress,'single card as poster');
 const singleAsOther=await toFeedPost(db,row,'UTC',undefined,other);
 assert.equal(singleAsOther.photoUrl,publicAddress,'single card as another account');
});

test('profile grid: the poster reads their own Everyone meal photo at the owner address',async()=>{
 const db=createClient('https://fixture.invalid','offline',{global:{fetch:async input=>{
  const url=new URL(input instanceof Request?input.url:String(input)),path=url.pathname;
  if(path.endsWith('/rpc/owner_meal_link_status'))return Response.json([]);
  if(path.endsWith('/posts'))return Response.json([{id:postId,user_id:owner,caption:'Meal',status:'processing',eaten_at:'2026-12-17T00:00:00Z',created_at:'2026-12-17T00:00:00Z',visibility:'everyone',post_media:[{id:mediaId,photo_secret:secret,position:0,storage_path:`${owner}/${postId}/0.jpg`,kind:'photo'}]}]);
  if(path.endsWith('/post_media'))return Response.json([]);
  return Response.json([]);
 }}});
 const page=await getProfileGrid(db,owner);
 assert.equal(page.posts.length,1);
 assert.equal(page.posts[0].photoUrl,ownerAddress,'grid as poster');
});

test('Days: the poster reads their own Everyone meal photo at the owner address',async()=>{
 const db=createClient('https://fixture.invalid','offline',{global:{fetch:async input=>{
  const url=new URL(input instanceof Request?input.url:String(input)),path=url.pathname;
  if(path==='/rest/v1/posts')return Response.json([{id:postId,caption:'Meal',status:'ready',visibility:'everyone',eaten_at:'2026-12-17T08:00:00Z',post_media:[{id:mediaId,position:0,storage_path:`${owner}/${postId}/0.jpg`,photo_secret:secret}],current_post_items:[]}]);
  if(path==='/rest/v1/intake_logs')return Response.json([]);
  if(path==='/rest/v1/meds_vitamins')return Response.json([]);
  throw Error('Unexpected read '+path);
 }}});
 const days=await getDays(db,owner,'UTC','2026-12-17','2026-12-17');
 assert.equal(days[0].posts.length,1);
 assert.equal(days[0].posts[0].photoUrl,ownerAddress,'Days as poster');
});

test('meal page: the poster gets the owner address; another account reading the Everyone meal gets the public address',async()=>{
 function fixture(){
  return createClient('https://fixture.invalid','offline',{global:{fetch:async input=>{
   const url=new URL(input instanceof Request?input.url:String(input)),path=url.pathname;
   if(path.endsWith('/posts'))return Response.json({id:postId,user_id:owner,caption:'Meal',status:'processing',eaten_at:'2026-12-17T00:00:00Z',created_at:'2026-12-17T00:00:00Z',visibility:'everyone',share_code:null,needs_input:null,analysis_initialized_at:null});
   if(path.endsWith('/post_media'))return Response.json([{id:mediaId,post_id:postId,kind:'photo',storage_path:`${owner}/${postId}/0.jpg`,photo_secret:secret,not_eaten:false,width:100,height:100}]);
   if(path.endsWith('/current_post_items'))return Response.json([]);
   if(path.endsWith('/profiles'))return Response.json({handle:'poster',avatar_media_id:null});
   if(path.endsWith('/saved_meals'))return Response.json(null);
   return Response.json([]);
  }}});
 }
 const asPoster=await getPostDetailCore(fixture(),postId,'UTC',owner);
 assert.equal(asPoster.photo.url,ownerAddress,'meal page as poster');
 assert.equal(asPoster.photos[0].previewUrl,ownerAddress);
 const asOther=await getPostDetailCore(fixture(),postId,'UTC',other);
 assert.equal(asOther.photo.url,publicAddress,'meal page as another account');
});
