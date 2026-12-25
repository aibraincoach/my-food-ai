// #1998 review: a food reading that finishes late must not replace the one the meal has now.
import test from 'node:test';import assert from 'node:assert/strict';import {createClient} from '@supabase/supabase-js';
import {user,checked} from './helpers.mjs';
test('only the job that owns the meal can save a food reading, and only for the photos the meal has now',async()=>{
 assert.equal(process.env.MFA_TEST_DISPOSABLE,'1');assert.equal(new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).hostname,'127.0.0.1');
 const owner=await user(1),db=createClient(process.env.NEXT_PUBLIC_SUPABASE_URL,process.env.SUPABASE_SECRET_KEY,{auth:{persistSession:false}});let post;
 try{
  post=checked(await db.from('posts').insert({user_id:owner.user.id,status:'processing',caption:'Food reading fixture',removal_analysis_base:{food_photo_ids:[],rows:[]}}).select('id').single()).id;
  const photo=async position=>checked(await db.from('post_media').insert({post_id:post,kind:'photo',position,storage_path:`${owner.user.id}/${crypto.randomUUID()}.jpg`}).select('id').single()).id;
  const job=async payload=>checked(await db.from('jobs').insert({post_id:post,kind:'correct',status:'running',payload:{post_ownership:true,...payload}}).select('id').single()).id;
  const own=async id=>checked(await db.from('posts').update({active_job_id:id}).eq('id',post));
  const stored=async()=>checked(await db.from('posts').select('removal_analysis_base').eq('id',post).single()).removal_analysis_base;
  const save=(id,ids,rows=[])=>db.rpc('save_food_analysis_base',{p_post_id:post,p_job_id:id,p_base:{food_photo_ids:ids,rows}});
  const first=await photo(0),older=await job({photo_added:true});await own(older);
  assert.ifError((await save(older,[first])).error);
  assert.deepEqual((await stored()).food_photo_ids,[first]);
  // A second photo arrives while the older job is still reading: its reading no longer covers the meal.
  const second=await photo(1),both=[first,second].sort();
  assert.equal((await save(older,[first])).error?.code,'PT409');
  // The newer job takes the meal over and saves; the older one, right photos or not, comes too late.
  checked(await db.from('jobs').update({status:'finished'}).eq('id',older));
  const newer=await job({photo_added:true});await own(newer);
  assert.ifError((await save(newer,both,[{name:'newer'}])).error);
  checked(await db.from('jobs').update({status:'finished'}).eq('id',newer));
  checked(await db.from('jobs').update({status:'running'}).eq('id',older));
  assert.equal((await save(older,both,[{name:'older'}])).error?.code,'PT409');
  assert.deepEqual(await stored(),{food_photo_ids:both,rows:[{name:'newer'}]});
  assert.ok((await owner.client.rpc('save_food_analysis_base',{p_post_id:post,p_job_id:newer,p_base:{food_photo_ids:both,rows:[]}})).error,'a signed-in person cannot call it');
 }finally{if(post)checked(await db.from('posts').delete().eq('id',post));}
});
