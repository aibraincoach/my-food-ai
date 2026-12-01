import test from 'node:test';import assert from 'node:assert/strict';import {createClient} from '@supabase/supabase-js';
import {getPostDetailCore,getPostDetailSecondary,getPostDetail} from '../src/lib/posts/items.ts';
const owner='11111111-1111-4111-8111-111111111111',id='22222222-2222-4222-8222-222222222222',item='55555555-5555-4555-8555-555555555555';
function fixture({hold=false,signError=false,host='baseten'}={}){
 const reads=[],releases=[];let exactPosts=0;
 const release=()=>{for(const resolve of releases.splice(0))resolve();};
 const db=createClient('https://fixture.invalid','offline',{global:{fetch:async(input,init)=>{
  const u=new URL(input instanceof Request?input.url:String(input)),path=u.pathname;reads.push(path);
  if(path.endsWith('/posts')&&u.searchParams.has('id')){exactPosts++;return Response.json({id,user_id:owner,caption:'Meal',status:'ready',eaten_at:'2026-11-04T01:00:00Z',created_at:'2026-11-04T01:00:00Z',needs_input:null,identify_host:host,identify_model:'fixture'});}
  if(path.endsWith('/post_media'))return Response.json([{id:'33333333-3333-4333-8333-333333333333',post_id:id,kind:'photo',storage_path:`${owner}/${id}/0.jpg`,photo_secret:'fixture-secret',not_eaten:false,width:100,height:100}]);
  if(path.endsWith('/current_post_items'))return Response.json([{id:item,name:'Rice',portion_grams:100,portion_text:'100 g',box:{left:0,top:0,right:50,bottom:50},mask_path:`${owner}/${id}/masks/${item}.png`,source:'model',supersedes:null,not_eaten_grams:null}]);
  if(path.endsWith('/item_nutrition'))return Response.json([{post_item_id:item,calories:100,protein_g:2,carbs_g:20,fat_g:1,fibre_g:null,sugar_g:null,sodium_mg:null,micronutrients:[],source_ref:'1'}]);
  if(path.endsWith('/rpc/feedback_revision'))return Response.json({modelCommentId:'c1',fingerprint:'fp'});
  if(path.endsWith('/profiles'))return Response.json({handle:'fixture',avatar_media_id:null});
  if(path.endsWith('/saved_meals'))return Response.json(null);
  if(path.endsWith('/object/sign/media')){if(hold)await new Promise(resolve=>releases.push(resolve));if(signError)return Response.json({message:'offline signing failure'},{status:500});return Response.json(JSON.parse(init.body).paths.map(path=>({path,signedURL:'/signed/'+path})));}
  if(path.endsWith('/intake_logs')){if(hold)await new Promise(resolve=>releases.push(resolve));return Response.json([]);}
  if(path.endsWith('/posts'))return Response.json([]); // Day-range hydration, not another identity read.
  throw Error('Unexpected read '+path);
 }}});
 return{db,reads,release,get exactPosts(){return exactPosts;}};
}
test('core returns stored summary/photo without requesting masks or hydration; one secondary resolves the same post snapshot',async()=>{
 const f=fixture({hold:true});const core=await getPostDetailCore(f.db,id);assert.ok(core);assert.equal(core.cardData.kcal,100);assert.ok(core.photo.url);assert.equal(core.items[0].maskUrl,null);assert.equal(f.exactPosts,1);
 assert.ok(!f.reads.some(p=>p.includes('/object/sign/')||p.endsWith('/intake_logs')),'core has no secondary dependency');
 let done=false;const secondary=getPostDetailSecondary(f.db,core).then(data=>{done=true;return data;});
 // Allow the real Supabase fetch promises to reach the held secondary responses.
 await new Promise(resolve=>setImmediate(resolve));assert.equal(done,false);assert.equal(f.exactPosts,1);assert.equal(core.cardData.kcal,100);
 f.release();const result=await secondary;assert.match(result.items[0].maskUrl,/masks/);assert.equal(result.cardData.kcal,100);assert.equal(result.isDrink,false);assert.equal(f.exactPosts,1);
});
test('API/agent composed reader keeps the complete result using the same single identity read',async()=>{
 const f=fixture();const detail=await getPostDetail(f.db,id);assert.equal(f.exactPosts,1);assert.equal(detail.post.id,id);assert.equal(detail.identification.model,'fixture');assert.match(detail.items[0].maskUrl,/masks/);assert.equal(detail.cardData.kcal,100);assert.ok(detail.dayHydration);assert.equal(detail.card.analysisFingerprint,'fp');
});
test('a secondary failure stays visible instead of inventing successful mask data',async()=>{
 const f=fixture({signError:true});const core=await getPostDetailCore(f.db,id);assert.ok(core.photo);await assert.rejects(()=>getPostDetailSecondary(f.db,core),/Meal outlines could not be loaded/);assert.equal(f.exactPosts,1);
});

test('Meta fallback trace stays secondary and uses the core identity without another post read',async()=>{
 const original=globalThis.fetch,url=process.env.NEXT_PUBLIC_SUPABASE_URL,key=process.env.SUPABASE_SECRET_KEY;let calls=0;
 process.env.NEXT_PUBLIC_SUPABASE_URL='https://trace.invalid';process.env.SUPABASE_SECRET_KEY='offline';
 globalThis.fetch=async input=>{const u=new URL(input instanceof Request?input.url:String(input));assert.equal(u.hostname,'trace.invalid');assert.ok(u.pathname.endsWith('/model_calls'));assert.equal(u.searchParams.get('post_id'),'eq.'+id);calls++;return Response.json({id:'failed-open'});};
 try{const f=fixture({host:'meta'}),core=await getPostDetailCore(f.db,id);assert.equal(calls,0);const secondary=await getPostDetailSecondary(f.db,core);assert.equal(calls,1);assert.equal(secondary.openFallback,true);assert.equal(f.exactPosts,1);}finally{globalThis.fetch=original;if(url===undefined)delete process.env.NEXT_PUBLIC_SUPABASE_URL;else process.env.NEXT_PUBLIC_SUPABASE_URL=url;if(key===undefined)delete process.env.SUPABASE_SECRET_KEY;else process.env.SUPABASE_SECRET_KEY=key;}
});
