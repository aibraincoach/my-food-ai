import test from 'node:test';
import assert from 'node:assert/strict';
import {readLinkMeal} from '../src/lib/sharing/link-read.ts';
import {photoForAccess} from '../src/lib/media/photo-access.ts';

const postId='f6f4d7d3-7661-4a88-964b-4107eaeb0986';
const mediaId='f6f4d7d3-7661-4a88-964b-4107eaeb0987';
const actorId='f6f4d7d3-7661-4a88-964b-4107eaeb0988';

test('private-link reader accepts 32, 33 and 100 photos',async()=>{
 for(const count of [32,33,100]){
  const photos=Array.from({length:count},()=>({media_id:mediaId,width:400,height:400}));
  const db={rpc:async name=>{
   assert.equal(name,'read_meal_share_link');
   return {data:{id:postId,caption:'test meal',show_name:false,photos,items:[]},error:null};
  }};
  const result=await readLinkMeal(new Request('http://127.0.0.1'), 'a'.repeat(22),db,false);
  assert.equal(result.status,200);
  assert.equal(result.meal.photos.length,count);
 }
});

test('authorized viewer positions extend to the 100th image',async()=>{
 const db={rpc:async name=>{assert.equal(name,'can_view_post');return {data:true,error:null};}};
 const ranges=[];
 const admin={
  from:()=>({
   select(){return this;},eq(){return this;},order(){return this;},
   range(first,last){ranges.push([first,last]);return this;},
   async maybeSingle(){return {data:{id:mediaId,post_id:postId,posts:{visibility:'followers',deleted_at:null}},error:null};},
  }),
  rpc:async name=>{assert.equal(name,'read_photo_screen');return {data:{mode:'legacy'},error:null};},
 };
 for(const position of [31,32,99]){
  assert.equal((await photoForAccess(admin,{kind:'viewer',postId,actorId,position,db})).id,mediaId);
 }
 assert.equal(await photoForAccess(admin,{kind:'viewer',postId,actorId,position:100,db}),null);
 assert.deepEqual(ranges,[[31,31],[32,32],[99,99]]);
});
