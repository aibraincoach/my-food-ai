import test from 'node:test';import assert from 'node:assert/strict';
import {createClient} from '@supabase/supabase-js';
import {replayCorrection} from '../src/lib/worker/jobs/correct.ts';
test('a half instruction scales this new meal314 to157 and keeps its own outline',async t=>{
 const saved=Object.fromEntries(['MODEL_API_KEY','MODEL_API_BASE_URL','NEXT_PUBLIC_SUPABASE_URL','SUPABASE_SECRET_KEY'].map(k=>[k,process.env[k]]));t.after(()=>{for(const [key,value]of Object.entries(saved)){if(value===undefined)delete process.env[key];else process.env[key]=value;}});process.env.MODEL_API_KEY='fixture';process.env.MODEL_API_BASE_URL='http://127.0.0.1:9/v1';process.env.NEXT_PUBLIC_SUPABASE_URL='http://127.0.0.1:1';process.env.SUPABASE_SECRET_KEY='fixture';
 t.mock.method(globalThis,'fetch',async(input,init)=>{
  const u=new URL(input instanceof Request?input.url:String(input));
  if(u.pathname.endsWith('/rest/v1/model_calls'))return new Response(null,{status:201});
  assert.equal(u.pathname,'/v1/responses');const content=JSON.parse(init.body).input[0].content;const supplied=JSON.parse(content[0].text);
  assert.equal(supplied.items[0].portion_grams,200);assert.equal(supplied.items[0].calories,314);assert.match(supplied.pending_messages[0].body,/half/);
  return Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({items:[{name:'Spaghetti',portion_text:'half plate',portion_grams:100,region_index:0,keep:null}],reply:'Half portion',needs_input:null})}]}]});
 });
 const db=createClient('http://127.0.0.1:1','fixture',{auth:{persistSession:false},global:{fetch:async input=>{
  const u=new URL(input instanceof Request?input.url:String(input));
  if(u.pathname.endsWith('/post_media'))return Response.json([{storage_path:'owner/new/0.jpg'}]);
  if(u.pathname.endsWith('/posts'))return Response.json({user_id:'owner',author_locale:'en',caption:'A full plate of spaghetti'});
  if(u.pathname.includes('/storage/'))return new Response(new Uint8Array([1,2,3]),{headers:{'Content-Type':'image/jpeg'}});
  if(u.pathname.endsWith('/post_items')){assert.equal(u.searchParams.get('post_id'),'eq.new');assert.equal(u.searchParams.get('id'),'eq.new-item');return Response.json({...own,supersedes:null});}
  if(u.pathname.endsWith('/item_nutrition')){assert.equal(u.searchParams.get('post_item_id'),'eq.new-item');return Response.json({...own,post_item_id:own.id});}
  if(u.pathname.endsWith('/model_calls'))return new Response(null,{status:201});
  throw Error('Unexpected own correction dependency '+u.pathname);
 }}});
 const own={id:'new-item',name:'Spaghetti',portion_text:'one plate',portion_grams:200,calories:314,protein_g:12,carbs_g:62,fat_g:2,fibre_g:2,sugar_g:1,sodium_mg:10,micronutrients:[],source_ref:'7',mask_path:'owner/new/masks/job/0.png',box:{left:0,top:0,right:1,bottom:1},resolution:null};
 const result=await replayCorrection(db,'new',[own],[{id:'comment',author:'user',body:'I ate half of the spaghetti',created_at:'2026-12-12T20:00:00Z'}],[]);
 assert.equal(result.rows[0].portion_grams,100);assert.equal(result.rows[0].nutrition.calories,157);assert.equal(result.rows[0].supersedes,'new-item');assert.equal(result.rows[0].mask_path,own.mask_path);
});
