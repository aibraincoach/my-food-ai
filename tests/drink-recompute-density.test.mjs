import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import {createClient} from '@supabase/supabase-js';
import {parseFoodDetail} from '../src/lib/fdc/client.ts';import {encodeCacheFood} from '../src/lib/fdc/cache.ts';import {US_FL_OZ_ML} from '../src/lib/nutrition/units.ts';
const {default:recompute}=await import('../src/lib/worker/jobs/recompute.ts');
const raw=JSON.parse(readFileSync(new URL('./fixtures/plain-drink-usda-records.json',import.meta.url),'utf8'))[0];
for(const hasPortion of [true,false])test(`recompute uses its selected record's ${hasPortion?'declared volume weight':'unknown density'}`,async(t)=>{
 const food=parseFoodDetail(raw,raw.fdcId);if(!hasPortion)food.declaredPortions=[];
 const current={id:'coffee',name:'Coffee',portion_grams:240,portion_text:'240 ml',supersedes:null,source:'model'},stored=new Map();let batch;
 const original=globalThis.fetch;t.after(()=>{globalThis.fetch=original});
 globalThis.fetch=async(input,init)=>{const u=new URL(input);if(u.hostname==='trace.invalid')return new Response(null,{status:201});assert.equal(u.hostname,'model.invalid','no USDA/provider request');return Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({id:171890,query:null,query_food:null,reason:'scripted captured coffee'})}]}],usage:{input_tokens:1,output_tokens:1}})};
 const reply=(init,rows)=>(new Headers(init?.headers).get('Accept')??'').includes('vnd.pgrst.object')?Response.json(rows[0]??null):Response.json(rows);
 const db=createClient('http://127.0.0.1:1','fixture',{auth:{persistSession:false},global:{fetch:async(input,init)=>{
  const u=new URL(input),path=u.pathname;
  if(path.endsWith('/current_post_items'))return reply(init,[{...current,item_nutrition:stored.get(current.id)}]);
  if(path.endsWith('/item_nutrition')){if(init?.method==='POST'){batch=JSON.parse(init.body);for(const row of batch)stored.set(row.post_item_id,row);return new Response(null,{status:201})}return reply(init,[...stored.values()]);}
  if(path.endsWith('/posts'))return reply(init,[{caption:'Coffee',status:'processing'}]);
  if(path.endsWith('/fdc_cache')){assert.equal(u.searchParams.get('query'),'eq.fdc-search-v4:coffee');return reply(init,[{response:{kind:'fdc-search-v4',query:'coffee',payload:{foods:[encodeCacheFood(food)]}}}]);}
  if(path.endsWith('/rpc/results_card_snapshot'))return Response.json(null);
  if(path.endsWith('/rpc/mark_post_ready'))return Response.json(false);
  if(path.includes('/rpc/'))return new Response(null,{status:204});
  throw Error('Unexpected fake DB path '+path);
 }}});
 await recompute(db,{id:'job',post_id:'post',kind:'recompute',status:'running',payload:{}});
 assert.equal(batch.length,1);assert.equal(batch[0].calories,hasPortion?240/US_FL_OZ_ML*29.6/100:null);
});
