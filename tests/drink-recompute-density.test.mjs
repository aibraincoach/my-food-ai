import {localRow} from './fixtures/local-foods.mjs';
import {META_API_BASE_URL} from '../src/lib/meta/client.ts';
import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import {createClient} from '@supabase/supabase-js';
import {parseFoodDetail} from '../src/lib/fdc/client.ts';import {encodeCacheFood} from '../src/lib/fdc/cache.ts';import {DECLARED_PORTION_FORMAT,US_FL_OZ_ML} from '../src/lib/nutrition/units.ts';
import {resolvePortionNutrition,rescalePortionNutrition} from '../src/lib/nutrition/portion.ts';
const {default:recompute}=await import('../src/lib/worker/jobs/recompute.ts');
const raw=JSON.parse(readFileSync(new URL('./fixtures/plain-drink-usda-records.json',import.meta.url),'utf8'))[2];
for(const mode of ['declared','unknown','native-ml','mixed-rematch'])test(`actual recompute publishes ${mode} quantity with nutrition before a later gram or volume edit`,async(t)=>{
 const food=parseFoodDetail(raw,raw.fdcId);
 if(mode==='unknown')food.declaredPortions=[];
 if(mode==='native-ml'){food.dataType='Branded';food.servingSizeUnit='ml';food.servingSize=100;food.declaredPortions=[];}
 const current={id:'cola',name:'Cola',portion_grams:330,portion_text:'330 ml',supersedes:null,source:'model'},stored=new Map();let batch,publications=0;
 const original=globalThis.fetch;t.after(()=>{globalThis.fetch=original});
 globalThis.fetch=async(input,init)=>{const u=new URL(input);if(u.hostname==='trace.invalid')return new Response(null,{status:201});assert.equal(u.href,`${META_API_BASE_URL}/responses`,'only the configured model endpoint is scripted; no USDA/provider request');return Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({id:JSON.parse(JSON.parse(init.body).input[0].content[0].text).candidates.find(row=>row.id===String(food.fdcId))?.id??null,query:null,query_food:null,reason:'scripted captured cola'})}]}],usage:{input_tokens:1,output_tokens:1}})};
 const reply=(init,rows)=>(new Headers(init?.headers).get('Accept')??'').includes('vnd.pgrst.object')?Response.json(rows[0]??null):Response.json(rows);
 const db=createClient('http://127.0.0.1:1','fixture',{auth:{persistSession:false},global:{fetch:async(input,init)=>{
  const u=new URL(input),path=u.pathname;
  if(path.endsWith('/current_post_items'))return reply(init,[{...current,item_nutrition:stored.get(current.id)},...(mode==='mixed-rematch'&&!u.searchParams.has('id')?[{id:'broth',name:'Hot-pot broth',portion_grams:0,portion_text:'0 g',source:'model',item_nutrition:stored.get('broth')}]:[])]);
  if(path.endsWith('/post_items'))return reply(init,[current]);
  if(path.endsWith('/item_nutrition')){assert.notEqual(init?.method,'POST','drink quantity must not use a separate nutrition-only write');return reply(init,[...stored.values()].filter(row=>!u.searchParams.get('post_item_id')?.startsWith('eq.')||u.searchParams.get('post_item_id')==='eq.'+row.post_item_id));}
  if(path.endsWith('/posts'))return reply(init,[{caption:mode==='mixed-rematch'?'Hot pot':'Cola',status:'processing'}]);
  if(path.endsWith('/fdc_cache')){
   const key=u.searchParams.get('query');
   if(key==='eq.fdc-search-v4:cola')return reply(init,[{fetched_at:new Date().toISOString(),response:{kind:'fdc-search-v4',query:'cola',payload:{foods:[encodeCacheFood(food)]}}}]);
   assert.equal(key,`eq.fdc-detail-v2:${food.fdcId}`);
   return reply(init,[{fetched_at:new Date().toISOString(),response:{kind:'fdc-detail-v2',fdcId:food.fdcId,declaredPortionFormat:DECLARED_PORTION_FORMAT,payload:encodeCacheFood(food)}}]);
  }
  if(path.endsWith('/rpc/search_reference_foods'))return Response.json(mode==='native-ml'?[]:[localRow({...food,foodPortions:mode==='unknown'?[]:raw.foodPortions})]);
  if(path.endsWith('/rpc/persist_recomputed_quantities')){
   const args=JSON.parse(init.body);assert.equal(args.p_post_id,'post');assert.equal(args.p_job_id,'job');
   assert.equal(args.p_expected[0].portion_grams,330);assert.equal(args.p_expected[0].portion_text,'330 ml');
   assert.equal(args.p_quantities.length,mode==='mixed-rematch'?2:1);if(mode==='mixed-rematch'){assert.equal(args.p_quantities.find(row=>row.id==='broth').portion_grams,0);assert.equal(args.p_nutrition.find(row=>row.post_item_id==='broth').calories,0);}batch=args.p_nutrition;
   Object.assign(current,args.p_quantities[0]);for(const row of batch)stored.set(row.post_item_id,row);publications++;
   return new Response(null,{status:204});
  }
  if(path.endsWith('/rpc/mark_post_ready'))return Response.json(false);
  if(path.includes('/rpc/'))return new Response(null,{status:204});
  throw Error('Unexpected fake DB path '+path);
 }}});
 await recompute(db,{id:'job',post_id:'post',kind:'recompute',status:'running',payload:mode==='mixed-rematch'?{operator:'rematch'}:{}});
 const grams=(mode==='declared'||mode==='mixed-rematch')?330/US_FL_OZ_ML*30.7:null,kcal=mode==='unknown'?null:42*((grams??330)/100);
 assert.equal(publications,1);assert.equal(batch.length,mode==='mixed-rematch'?2:1);assert.equal(current.portion_grams,grams);assert.equal(batch[0].calories,kcal);
 const byGrams=await resolvePortionNutrition(db,'post','cola','Cola',grams??330,grams===null?'330 g':'342.57 g');
 assert.equal(byGrams.calories,(mode==='declared'||mode==='mixed-rematch')?kcal:mode==='unknown'?42*3.3:null,'declared mass does not apply density twice; an entered gram amount resolves a gram reference, while native ml without density stays unknown');
 const byVolume=await resolvePortionNutrition(db,'post','cola','Cola',null,'660 ml');
 assert.equal(byVolume.calories,kcal===null?null:kcal*2);
 assert.equal(rescalePortionNutrition(stored.get('cola'),current.portion_grams,null,current.portion_text,'660 ml').calories,byVolume.calories,'correction replay shares the same quantity basis');
});
