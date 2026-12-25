// #1998 review: a food reading that finishes late must not replace the one the meal has now.
import test from 'node:test';import assert from 'node:assert/strict';import {createClient} from '@supabase/supabase-js';
import {user,checked} from './helpers.mjs';
import {mealSummaryMessage} from '../../src/lib/posts/comment-message.ts';
test('a food reading is saved only with the foods, by the job that owns the meal, for the photos it has now',async()=>{
 assert.equal(process.env.MFA_TEST_DISPOSABLE,'1');assert.equal(new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).hostname,'127.0.0.1');
 const owner=await user(1),db=createClient(process.env.NEXT_PUBLIC_SUPABASE_URL,process.env.SUPABASE_SECRET_KEY,{auth:{persistSession:false}});let post;
 try{
  post=checked(await db.from('posts').insert({user_id:owner.user.id,status:'processing',caption:'Food reading fixture',removal_analysis_base:{food_photo_ids:[],rows:[]}}).select('id').single()).id;
  const photo=async position=>checked(await db.from('post_media').insert({post_id:post,kind:'photo',position,storage_path:`${owner.user.id}/${crypto.randomUUID()}.jpg`}).select('id').single()).id;
  const job=async payload=>checked(await db.from('jobs').insert({post_id:post,kind:'correct',status:'running',payload:{post_ownership:true,correction_from_sequence:0,...payload}}).select('id').single()).id;
  const own=async id=>checked(await db.from('posts').update({active_job_id:id}).eq('id',post));
  const stored=async()=>checked(await db.from('posts').select('removal_analysis_base').eq('id',post).single()).removal_analysis_base;
  const item=grams=>({name:'Fixture toast',portion_text:`${grams} g`,portion_grams:grams,box:null,mask_path:null,supersedes:null,nutrition:{calories:grams,protein_g:1,carbs_g:1,fat_g:1,fibre_g:0,sugar_g:0,sodium_mg:0,micronutrients:[],source_ref:'1'}});
  const foods=async()=>checked(await db.from('current_post_items').select('id,portion_grams').eq('post_id',post));
  const args=(id,ids,rows,expected,grams)=>({p_post_id:post,p_job_id:id,p_expected:expected,p_items:[item(grams)],p_message:mealSummaryMessage({calories:grams,protein_g:1,carbs_g:1,fat_g:1,fibre_g:0,sugar_g:0,sodium_mg:0,micronutrients:[]},[],[{name:'Fixture toast',sourceRef:'1'}]),p_question:null,p_base:{food_photo_ids:ids,rows}});
  const save=async(id,ids,rows=[],grams=100,expected=null)=>db.rpc('persist_photo_correction_with_base',args(id,ids,rows,expected??(await foods()).map(row=>row.id),grams));
  const first=await photo(0),older=await job({photo_added:true});await own(older);
  assert.ifError((await save(older,[first])).error);
  assert.deepEqual((await stored()).food_photo_ids,[first]);
  assert.deepEqual((await foods()).map(row=>Number(row.portion_grams)),[100]);
  // A second photo arrives while the older job is still reading: its reading no longer covers the meal.
  const second=await photo(1),both=[first,second].sort();
  assert.equal((await save(older,[first])).error?.code,'PT409');
  // The newer job takes the meal over and saves; the older one, right photos or not, comes too late.
  checked(await db.from('jobs').update({status:'finished'}).eq('id',older));
  const newer=await job({photo_added:true,correction_from_sequence:1});await own(newer);
  // Foods changed by hand meanwhile: neither the foods nor the reading is saved.
  assert.equal((await save(newer,both,[{name:'newer'}],50,[crypto.randomUUID()])).error?.code,'PT409');
  assert.deepEqual((await stored()).food_photo_ids,[first]);assert.deepEqual((await foods()).map(row=>Number(row.portion_grams)),[100]);
  assert.ifError((await save(newer,both,[{name:'newer'}])).error);
  checked(await db.from('jobs').update({status:'finished'}).eq('id',newer));
  checked(await db.from('jobs').update({status:'running'}).eq('id',older));
  assert.equal((await save(older,both,[{name:'older'}])).error?.code,'PT409');
  assert.deepEqual(await stored(),{food_photo_ids:both,rows:[{name:'newer'}]});
  assert.ok((await owner.client.rpc('persist_photo_correction_with_base',args(newer,both,[],[],1))).error,'a signed-in person cannot call it');
 }finally{if(post)checked(await db.from('posts').delete().eq('id',post));}
});
