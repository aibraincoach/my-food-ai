import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {admin,user,checked} from './helpers.mjs';
import {savePost} from '../../src/lib/posts/saved.ts';
test('server saving refuses processing and foreign meals; the ready version saves under the same owner',async()=>{
 const db=admin(),owner=await user(1),other=await user(2),post=randomUUID();let saved;
 try{
  checked(await db.from('posts').insert({id:post,user_id:owner.user.id,caption:'Saved readiness fixture',status:'processing'}));
  const item=checked(await db.from('post_items').insert({post_id:post,name:'Rice',source:'model',portion_grams:100}).select('id').single());
  checked(await db.from('item_nutrition').insert({post_item_id:item.id,calories:100,protein_g:2,carbs_g:20,fat_g:1,micronutrients:[],source_ref:'fixture'}));
  await assert.rejects(()=>savePost(db,post,owner.user.id),error=>error.code==='42501');
  assert.deepEqual(checked(await db.from('saved_meals').select('id').eq('source_post_id',post)),[]);
  checked(await db.from('posts').update({status:'ready'}).eq('id',post));
  await assert.rejects(()=>savePost(db,post,other.user.id),error=>error.failure?.code==='route_6798c08ac231');
  saved=(await savePost(db,post,owner.user.id)).id;
  const row=checked(await owner.client.from('saved_meals').select('id,user_id,source_post_id').eq('id',saved).single());
  assert.deepEqual(row,{id:saved,user_id:owner.user.id,source_post_id:post});
  assert.deepEqual(checked(await other.client.from('saved_meals').select('id').eq('id',saved)),[]);
  assert.ok((await owner.client.from('saved_meals').insert({user_id:owner.user.id,name:'Direct write',items:[]})).error,'clients cannot bypass server-only saving');
 }finally{
  if(saved)checked(await db.from('saved_meals').delete().eq('id',saved));
  checked(await db.from('posts').delete().eq('id',post));
  await owner.client.auth.signOut({scope:'local'});await other.client.auth.signOut({scope:'local'});
 }
});
