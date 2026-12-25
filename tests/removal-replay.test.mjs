import {formatCommentMessage} from '../src/lib/posts/comment-message.ts';
import {nutritionTranslator} from '../src/i18n/nutrition.ts';
// Run: node --import tsx --env-file=.env.local --test tests/removal-replay.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {createClient} from '@supabase/supabase-js';
import {createRequire} from 'node:module';
const recompute=createRequire(import.meta.url)('../src/lib/worker/jobs/recompute.ts').default;
const t='2026-11-02T00:00:00Z';
const nutrition=(id,grams)=>({post_item_id:id,calories:grams,protein_g:grams/10,carbs_g:grams/5,fat_g:grams/20,fibre_g:0,sugar_g:0,sodium_mg:0,micronutrients:[],source_ref:'123',food_category:'baked products'});
const food=(id,grams,created_at=t)=>({id,name:'Toast',source:'model',portion_grams:grams,portion_text:`${grams} g`,created_at,not_eaten_grams:null,not_eaten_calories:null,box:null,mask_path:null,supersedes:null});
const receipt=photo=>({id:'receipt-'+photo.id,payload:{remainder_photo_id:photo.id,remainder_applied:true}});
const comment=(id,body,author='user',reverted_at=null)=>({id,body,author,created_at:t,reverted_at});

async function fixture({comments=[],photos=[],reason='media_removed',commentId,approximation,storedBase,foodIds=[],name='Toast',expectedError,receipts,receiptFailure=false}={}){
 const calls={corrections:[],remainders:[],downloads:[],saved:null,modelKinds:[],receiptReads:[]};
 const priorFetch=globalThis.fetch,priorKey=process.env.MODEL_API_KEY;process.env.MODEL_API_KEY='fixture';
 globalThis.fetch=async(_input,init)=>{
  let body={};try{body=JSON.parse(init?.body??'{}');}catch{}
  if(!body.model)return new Response(null,{status:201});
  calls.modelKinds.push(body.text?.format?.name??'other');
  let result;
  if(body.text?.format?.name==='correct'){
   const input=JSON.parse(body.input[0].content[0].text);calls.corrections.push(input);
   const grams=Number(input.items[0].portion_grams)/2;
   result={items:[{name:'Toast',portion_text:`${grams} g`,portion_grams:grams,region_index:0,keep:null}],reply:'Updated the meal.',needs_input:null};
  }else{
   calls.remainders.push(body.input[0].content[0].text);
   result={matches_meal:true,clear_photo:true,items:[{index:0,remaining_grams:calls.downloads.at(-1)?.endsWith('/3.jpg')?10:20,total_count:null,remaining_count:null,unit:null}]};
  }
  return Response.json({id:'fixture-model',status:'completed',output:[{type:'message',role:'assistant',content:[{type:'output_text',text:JSON.stringify(result)}]}]});
 };
 const db=createClient('http://127.0.0.1:1','fixture',{auth:{persistSession:false},global:{fetch:async(input,init)=>{
  const url=new URL(input),path=url.pathname;
  if(path.endsWith('/current_post_items'))return Response.json([food('current',50,'2026-11-02T00:01:00Z')]);
  if(path.endsWith('/item_nutrition'))return Response.json([nutrition('current',50)]);
  if(path.endsWith('/post_items'))return Response.json([{...food('identify',400),name,item_nutrition:{...nutrition('identify',400),...(approximation?{micronutrients:[{nutrientId:1008,nutrientName:'Energy',unitName:'KCAL',value:400,basis:'portion',approximation:{...approximation,sourceRef:'123'}}]}:{})}},{...food('current',50,'2026-11-02T00:01:00Z'),item_nutrition:nutrition('current',50)}]);
  if(path.endsWith('/jobs')){
   calls.receiptReads.push(Object.fromEntries(url.searchParams));
   assert.equal(init.method,'GET');assert.equal(url.searchParams.get('select'),'id,payload,created_at,finished_at');assert.equal(url.searchParams.get('post_id'),'eq.post');assert.equal(url.searchParams.get('kind'),'eq.remainder');assert.equal(url.searchParams.get('payload'),'cs.{"remainder_applied":true}');
   if(receiptFailure)return Response.json({message:'Fixture accepted-receipt read unavailable',code:'XX000'},{status:503});
   return Response.json(receipts??photos.map(receipt));
  }
  if(path.endsWith('/post_comments'))return Response.json(url.searchParams.has('or')?[]:[comment('initial','Consumed: 400 kcal.','model'),...comments]);
  if(path.endsWith('/post_media'))return Response.json(url.searchParams.get('not_eaten')==='eq.true'?photos:foodIds.map((id,index)=>({id,storage_path:`owner/post/${index}.jpg`})));
  if(path.endsWith('/posts'))return Response.json({user_id:'owner',caption:'Toast',analysis_initialized_at:t,removal_analysis_base:storedBase});
  if(path.includes('/storage/')){calls.downloads.push(path);return new Response(new Uint8Array([1]),{headers:{'Content-Type':'image/jpeg'}});}
  if(path.endsWith('/persist_food_removal_rebuild')){calls.saved=JSON.parse(init.body);return Response.json({message:'fixture captured atomic save',code:'PT409'},{status:409});}
  throw Error(`Unexpected fixture request ${path}`);
 }}});
 try{await assert.rejects(recompute(db,{id:'job',post_id:'post',payload:{reason,...(commentId?{comment_id:commentId}:{})}}),error=>{calls.failure=error.message;if(expectedError)assert.match(error.message,expectedError);return true;});return calls;}
 finally{globalThis.fetch=priorFetch;if(priorKey===undefined)delete process.env.MODEL_API_KEY;else process.env.MODEL_API_KEY=priorKey;}
}

test('removal replays corrections once then the latest whole-meal leftovers snapshot',async()=>{
 const calls=await fixture({comments:[comment('first','Halve it.'),comment('removed','Double it.','user',t),comment('third','Halve it again.')],photos:[{id:'photo1',storage_path:'owner/post/1.jpg'},{id:'photo3',storage_path:'owner/post/3.jpg'}]});
 assert.equal(calls.corrections.length,2);assert.deepEqual(calls.corrections.map(input=>input.pending_messages.map(row=>row.id)),[['first'],['third']]);
 assert.deepEqual(calls.corrections.map(input=>input.items[0].portion_grams),[400,200],'current 50g snapshot must not become the rebuild base');
 assert.equal(calls.receiptReads.length,1,'accepted receipt read must succeed before replay');
 assert.equal(calls.remainders.length,1);assert.match(calls.remainders[0],/100 grams/);
 assert.equal(calls.downloads.length,1);assert.ok(calls.downloads[0].endsWith('/owner/post/3.jpg'));
 assert.ok(calls.saved,'one atomic final revision was prepared');assert.deepEqual(calls.saved.p_expected,['current']);assert.deepEqual(calls.saved.p_comments,['first','third']);assert.deepEqual(calls.saved.p_photos,['photo1','photo3']);
 assert.equal(calls.saved.p_items[0].portion_grams,90);assert.equal(calls.saved.p_items[0].not_eaten_grams,10);assert.equal(calls.saved.p_items[0].nutrition.calories,90);assert.equal(calls.saved.p_items[0].nutrition.food_category,'baked products');
});

test('removing the only correction restores identify without reusing the corrected current revision',async()=>{
 const calls=await fixture({comments:[comment('removed','Halve it.','user',t)]});
 assert.equal(calls.corrections.length,0);assert.equal(calls.remainders.length,0);assert.equal(calls.saved.p_items[0].portion_grams,400);assert.equal(calls.saved.p_items[0].nutrition.calories,400);assert.deepEqual(calls.saved.p_comments,[]);
});

test('foreign or traversal leftovers paths are refused before downloading or calling the remainder model',async()=>{
 for(const path of ['victim/post/1.jpg','owner/other/1.jpg','owner/post/../other/1.jpg']){
  const calls=await fixture({photos:[{id:'foreign',storage_path:path}]});assert.deepEqual(calls.downloads,[]);assert.deepEqual(calls.remainders,[]);assert.equal(calls.saved,null);assert.match(calls.failure,/Leftovers photo does not belong to this meal/,'ownership fence must be exercised after successful receipt read');
 }
});


test('removal preserves quoted user words without treating them as generated claims',async()=>{
 const text='Use the remaining half, not what was left.';
 const calls=await fixture({reason:'correction_reverted',commentId:'removed',comments:[comment('removed',text,'user',t)]});
 assert.ok(calls.saved,'quoted user language must not block the atomic rebuild');
 assert.equal(formatCommentMessage(calls.saved.p_message,nutritionTranslator('en'),'en'),`Removed the correction "${text}". Consumed: 400 kcal.`);
 assert.equal(calls.saved.p_items[0].portion_grams,400);
 assert.equal('p_reply' in calls.saved,false);
 assert.ok(formatCommentMessage(calls.saved.p_message,nutritionTranslator('ja'),'ja').includes(text),'user quote stays data across locales');
});

// Fixed main strings cover the stored removal writer, not the table renderer.
test('removed rebuild keeps main English for estimate and closest-USDA annotations',async()=>{
 for(const [kind,expected]of [
  ['estimate','Removed the leftovers photo. Consumed: 400 kcal. Nutrition for Toast is a model estimate, fixture basis.'],
  ['closest','Removed the leftovers photo. Consumed: 400 kcal. Nutrition for Toast is taken from the closest USDA record, fixture basis.'],
 ]){
  const calls=await fixture({approximation:{kind,basis:'fixture basis'}});
  assert.equal(formatCommentMessage(calls.saved.p_message,nutritionTranslator('en'),'en'),expected);
 }
});

const retainedFoodIds=['10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000003'];
const freshBase={food_photo_ids:retainedFoodIds,rows:[{name:'Toast',portion_text:'200 g',portion_grams:200,box:null,mask_path:null,nutrition:nutrition('fresh',200)}]};
test('leftovers removal after food removal starts from stored uncorrected base and never identifies again',async()=>{
 const calls=await fixture({storedBase:freshBase,foodIds:retainedFoodIds,comments:[comment('halve','Halve it.')],photos:[{id:'kept-leftovers',storage_path:'owner/post/4.jpg'}]});
 assert.ok(calls.saved,calls.failure);
 assert.deepEqual(calls.corrections.map(input=>input.items[0].portion_grams),[200],'do not replay from old400g or already corrected50g');
 assert.equal(calls.saved.p_items.length,1);assert.equal(calls.saved.p_items[0].portion_grams,80);assert.equal(calls.saved.p_items[0].nutrition.calories,80);assert.deepEqual(calls.modelKinds.filter(kind=>kind!=='other'),['correct','remainder']);assert.ok(!calls.modelKinds.includes('identify'));assert.equal(calls.saved.p_base,null,'reuse existing durable base');
});
test('correction undo after food removal restores new base without bringing old food back or calling a model',async()=>{
 const calls=await fixture({reason:'correction_reverted',commentId:'undo',storedBase:freshBase,foodIds:retainedFoodIds,comments:[comment('undo','Halve it.','user',t)]});
 assert.equal(calls.saved.p_items.length,1);assert.equal(calls.saved.p_items[0].portion_grams,200);assert.equal(calls.saved.p_items[0].nutrition.calories,200);assert.deepEqual(calls.modelKinds,[]);
});
test('mismatched stored food-photo ids fail visibly before any replay or persist',async()=>{
 const calls=await fixture({storedBase:freshBase,foodIds:[retainedFoodIds[0]]});assert.match(calls.failure,/base photos do not match/);assert.deepEqual(calls.modelKinds,[]);assert.equal(calls.saved,null);
});
test('removal rejects banned model approximation names before storing a message',async()=>{
 const calls=await fixture({name:'Toast remaining',approximation:{kind:'estimate',basis:'fixture basis'},expectedError:/Removal reply contained unsupported wording/});
 assert.equal(calls.saved,null,'banned model text cannot reach the persistence RPC');
});

test('real removal rebuild reads the older accepted receipt when a newer photo was rejected',async()=>{
 const photos=[{id:'accepted',storage_path:'owner/post/1.jpg'},{id:'rejected',storage_path:'owner/post/3.jpg'}];
 const calls=await fixture({photos,receipts:[receipt(photos[0])]});
 assert.equal(calls.receiptReads.length,1);assert.equal(calls.remainders.length,1);assert.equal(calls.downloads.length,1);assert.ok(calls.downloads[0].endsWith('/owner/post/1.jpg'));assert.equal(calls.saved.p_items[0].portion_grams,380);assert.equal(calls.saved.p_items[0].nutrition.calories,380);assert.equal(calls.saved.p_items[0].not_eaten_grams,20);assert.deepEqual(calls.saved.p_photos,['accepted','rejected'],'all input photos remain the atomic revision fence');
});
test('real removal rebuild refuses accepted-receipt transport failure before photo/model/persistence',async()=>{
 const calls=await fixture({photos:[{id:'accepted',storage_path:'owner/post/1.jpg'}],receiptFailure:true,expectedError:/Accepted leftovers receipts could not be read/});
 assert.ok(calls.receiptReads.length>=1);assert.deepEqual(calls.remainders,[]);assert.deepEqual(calls.downloads,[]);assert.deepEqual(calls.modelKinds,[]);assert.equal(calls.saved,null);
});
