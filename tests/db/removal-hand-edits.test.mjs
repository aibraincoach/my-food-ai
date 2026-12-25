// #1987 through the real writers: analysis -> amount typed -> correction -> second amount typed -> corrections taken back.
// Disposable local stack only. The model and USDA answers are made up here; nothing outside is called.
import test from 'node:test';import assert from 'node:assert/strict';import {createClient} from '@supabase/supabase-js';
import {user,checked} from './helpers.mjs';
import {persistAnalysis} from '../../src/lib/pipeline/persist.ts';
import {getCurrentItems} from '../../src/lib/nutrition/totals.ts';
import {getDayTotals} from '../../src/lib/posts/days.ts';
import {editPostItem} from '../../src/lib/posts/items.ts';
import recomputeModule from '../../src/lib/worker/jobs/recompute.ts';
import correctModule from '../../src/lib/worker/jobs/correct.ts';
const recompute=recomputeModule.default??recomputeModule,correct=correctModule.default??correctModule;

test('typed amounts survive corrections being taken back, in the meal and in the day total',async()=>{
 assert.equal(process.env.MFA_TEST_DISPOSABLE,'1');assert.equal(new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).hostname,'127.0.0.1');
 const today=new Date().toISOString().slice(0,10),owner=await user(1),fetcher=globalThis.fetch;let post,answer=null;
 globalThis.fetch=async(input,init)=>{
  const url=new URL(typeof input==='string'||input instanceof URL?input:input.url);
  if(url.protocol==='data:'||url.protocol==='blob:')return fetcher(input,init);
  if(url.hostname==='api.nal.usda.gov'&&answer)return Response.json({foods:[{fdcId:9901987,description:'Fixture toast',dataType:'SR Legacy',foodCategory:'Baked Products',foodNutrients:[[1008,'Energy','KCAL',200],[1003,'Protein','G',5],[1004,'Total lipid (fat)','G',2],[1005,'Carbohydrate, by difference','G',40]].map(([nutrientId,nutrientName,unitName,value])=>({nutrientId,nutrientName,unitName,value}))}]});
  assert.ok(['127.0.0.1','localhost'].includes(url.hostname),`No outside call: ${url.hostname}`);
  if(url.pathname.endsWith('/responses')){
   const body=JSON.parse(init.body);
   if(answer&&body.text?.format?.name==='search_query')return Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({id:9901987,query:null,query_food:null,reason:'Same food.'})}]}]});
   assert.equal(body.text?.format?.name,'correct');
   const items=JSON.parse(body.input[0].content[0].text).items;
   return Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({items:answer?answer().map(row=>({...row,region_index:0,keep:null})):items.map((row,index)=>({name:row.name,portion_text:`${row.portion_grams/2} g`,portion_grams:row.portion_grams/2,region_index:index,keep:null})),reply:'Halved.',needs_input:null})}]}]});
  }
  return fetcher(input,init);
 };
 const db=createClient(process.env.NEXT_PUBLIC_SUPABASE_URL,process.env.SUPABASE_SECRET_KEY,{auth:{persistSession:false}});
 try{
  const dayCalories=async()=>{const [day]=await getDayTotals(owner.client,owner.user.id,'UTC',[today]);return Number(day?.kcal??0);};
  const before=await dayCalories();
  post=checked(await db.from('posts').insert({user_id:owner.user.id,status:'processing',caption:'Hand edit fixture',eaten_at:new Date().toISOString(),render_time_zone:'UTC'}).select('id').single()).id;
  // Every step runs as the only live job of the meal, as the worker would run it.
  const job=async(kind,payload={})=>{
   checked(await db.from('jobs').update({status:'finished'}).eq('post_id',post).in('status',['queued','running']));
   const row=checked(await db.from('jobs').insert({post_id:post,kind,status:'running',payload:{post_ownership:true,...payload}}).select('*').single());
   checked(await db.from('posts').update({active_job_id:row.id,status:'processing'}).eq('id',post));return row;
  };
  const stored=(name,grams,ref)=>({name,portion_text:`${grams} g`,portion_grams:grams,calories:grams*2,protein_g:1,carbs_g:1,fat_g:1,fibre_g:0,sugar_g:0,sodium_mg:0,micronutrients:[],source_ref:ref,post_item_id:'fixture'});
  const analysis=await job('analyze');
  await persistAnalysis(db,{postId:post,regions:[],captionOnly:[{name:'Fixture toast',portionText:'400 g',portionGrams:400,confidence:0.9},{name:'Fixture egg',portionText:'100 g',portionGrams:100,confidence:0.9}],summary:'',needsInput:null,hasNotEaten:true},
   [stored('Fixture toast',400,'9901987'),stored('Fixture egg',100,'9901988')],analysis.id);
  checked(await db.from('posts').update({status:'ready',active_job_id:null}).eq('id',post));
  const meal=async()=>Object.fromEntries((await getCurrentItems(db,post,{requireNutrition:true})).map(row=>[row.name,[Number(row.portion_grams),Number(row.calories)]]));
  assert.deepEqual(await meal(),{'Fixture toast':[400,800],'Fixture egg':[100,200]});
  const type=async(name,grams)=>{const item=(await getCurrentItems(db,post)).find(row=>row.name===name);
   assert.ifError((await editPostItem(db,post,owner.user.id,{action:'portion',item_id:item.id,portion_grams:grams})).error);await recompute(db,await job('recompute'));};
  const say=async body=>{const comment=checked(await db.from('post_comments').insert({post_id:post,author:'user',body}).select('id').single());await correct(db,await job('correct'));return comment.id;};
  const takeBack=async id=>{assert.equal(checked(await owner.client.rpc('revert_correction',{p_comment_id:id})),true);await recompute(db,await job('recompute',{reason:'correction_reverted',comment_id:id}));};

  await type('Fixture toast',250);
  const first=await say('I ate half.');
  assert.deepEqual(await meal(),{'Fixture toast':[125,250],'Fixture egg':[50,100]});
  await type('Fixture egg',70);
  const second=await say('And half again.');
  await takeBack(second);
  assert.deepEqual(await meal(),{'Fixture toast':[125,250],'Fixture egg':[70,140]},'both typed amounts stay; the first correction still counts once');
  assert.equal(await dayCalories()-before,390);
  await takeBack(first);
  assert.deepEqual(await meal(),{'Fixture toast':[250,500],'Fixture egg':[70,140]},'with no correction left, exactly what the person typed');
  assert.equal(await dayCalories()-before,640);
  // A third correction swaps in two foods of one name; the amount typed on one of them could belong to either.
  answer=()=>[{name:'Fixture toast',portion_text:'60 g',portion_grams:60},{name:'Fixture toast',portion_text:'80 g',portion_grams:80}];
  const third=await say('It was two slices.');answer=null;
  const slice=(await getCurrentItems(db,post)).find(row=>Number(row.portion_grams)===60);
  assert.ifError((await editPostItem(db,post,owner.user.id,{action:'portion',item_id:slice.id,portion_grams:90})).error);await recompute(db,await job('recompute'));
  // Neither slice says which food it came from, as after a rebuild that found no single match.
  const held=(await getCurrentItems(db,post)).map(row=>row.id).sort(),heldDay=await dayCalories();
  checked(await db.from('post_items').update({supersedes:null}).eq('post_id',post).in('portion_grams',[60,80]).eq('source','model'));
  await takeBack(third);
  assert.deepEqual((await getCurrentItems(db,post)).map(row=>row.id).sort(),held,'the foods are untouched');
  assert.equal(await dayCalories(),heldDay,'the meal still counts in the day');
  assert.equal(checked(await db.from('posts').select('status').eq('id',post).single()).status,'ready');
  assert.equal(checked(await db.from('post_comments').select('reverted_at').eq('id',third).single()).reverted_at,null,'the correction is back');
  const notes=checked(await owner.client.from('post_comments').select('message').eq('post_id',post).eq('message->>code','removalStopped'));
  assert.deepEqual(notes.map(row=>row.message.values.correction),['It was two slices.']);
 }finally{globalThis.fetch=fetcher;await db.from('fdc_cache').delete().ilike('query','%fixture toast%');if(post){await db.from('saved_meals').delete().eq('source_post_id',post);checked(await db.from('posts').delete().eq('id',post));}}
});
