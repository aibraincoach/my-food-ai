import test from 'node:test';
import assert from 'node:assert/strict';
import {createClient} from '@supabase/supabase-js';
import {listSaved} from '../src/lib/posts/saved.ts';
const owner='11111111-1111-4111-8111-111111111111',post='22222222-2222-4222-8222-222222222222',media='33333333-3333-4333-8333-333333333333';
test('saved photo thumbnails use stable identities and omit legacy result cards without signing',async()=>{
 for(const secret of [null,'a'.repeat(32)]){
  const signed=[];
  const db=createClient('https://fixture.invalid','offline',{global:{fetch:async(input,init)=>{
   const url=new URL(input instanceof Request?input.url:String(input));
   if(url.pathname.endsWith('/saved_meals'))return Response.json([{id:'saved',source_post_id:post},{id:'card',source_post_id:'card-post'}]);
   if(url.pathname.endsWith('/post_media'))return Response.json([{id:media,post_id:post,kind:'photo',photo_secret:secret,storage_path:`${owner}/${post}/0.jpg`},{id:'card',post_id:'card-post',kind:'card',storage_path:`${owner}/card-post/card.png`}]);
   if(url.pathname.endsWith('/object/sign/media')){const paths=JSON.parse(init.body).paths;signed.push(...paths);return Response.json(paths.map(path=>({path,signedURL:'/signed/'+path})));}
   throw Error('Unexpected '+url.pathname);
  }}});
  const {meals:rows}=await listSaved(db,owner);
  assert.equal(rows[0].thumbnail,`/api/media/feed/${owner}/${post}/${media}/sharp-v2-1080.webp`);
  if(secret){assert.equal(rows[0].thumbnail.includes(secret),false,'Saved owner view never publishes a photo capability');assert.equal(JSON.stringify(rows).includes(secret),false,'PageDTO exposes no photo capability field');}
  assert.deepEqual(signed,[]);assert.equal(rows[1].thumbnail,null,'live nutrition replaces the legacy result-card thumbnail');
 }
});

test('paged Saved omits a foreign thumbnail without signing it or hiding the saved meal',async()=>{
 let signed=0;
 const db=createClient('https://fixture.invalid','offline',{global:{fetch:async(input)=>{
  const url=new URL(input instanceof Request?input.url:String(input));
  if(url.pathname.endsWith('/saved_meals'))return Response.json([{id:'saved',source_post_id:post}]);
  if(url.pathname.endsWith('/post_media'))return Response.json([{id:media,post_id:post,kind:'card',storage_path:'different-owner/card.png'}]);
  signed++;throw Error('Foreign media must not be signed');
 }}});
 const page=await listSaved(db,owner);assert.equal(page.meals.length,1);assert.equal(page.meals[0].thumbnail,null);assert.equal(JSON.stringify(page).includes('different-owner'),false);assert.equal(signed,0);
});
