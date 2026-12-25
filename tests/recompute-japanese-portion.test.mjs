// #2016: the Japanese table writes 'Tr' (a trace) or '-' (not measured) for some amounts. A new portion of such a food scales
// the numbers it has. It was looked up again by name, and could come back as another food.
import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
import {createClient} from '@supabase/supabase-js';
import {importRows} from '../scripts/lib/mext-import.mjs';
import {selectedResolution} from '../src/lib/nutrition/resolution.ts';

const rice=importRows(JSON.parse(readFileSync(new URL('./fixtures/mext-source-sample.json',import.meta.url),'utf8')),{}).find(row=>row.food_number==='01088');
for(const marker of ['Tr','-'])test('a new portion keeps the Japanese table food and its numbers when its fat is marked '+marker,async t=>{
 const savedFetch=globalThis.fetch;let lookups=0;
 globalThis.fetch=async input=>{if(/\/v1\/responses|fdc|usda/i.test(String(input?.url??input))){lookups++;throw Error('No model or USDA request is expected');}return new Response(null,{status:204});};
 t.after(()=>{globalThis.fetch=savedFetch;});
 const {default:recompute}=await import('../src/lib/worker/jobs/recompute.ts');
 const record={...rice,nutrients:{...rice.nutrients,1004:{...rice.nutrients[1004],value:null,marker}}};
 const current={id:'copy',name:'cooked rice',portion_grams:200,portion_text:null,supersedes:'original',source:'user'};
 const stored=new Map([['original',{post_item_id:'original',calories:156,protein_g:2.5,carbs_g:37.1,fat_g:null,fibre_g:null,sugar_g:null,sodium_mg:1,micronutrients:[],source_ref:'mext:01088',resolution:selectedResolution('cooked rice','mext:01088'),food_category:null}]]);
 let batch=null;const reply=(init,rows)=>(new Headers(init?.headers).get('Accept')??'').includes('vnd.pgrst.object')?Response.json(rows[0]??null):Response.json(rows);
 const db=createClient('http://127.0.0.1:1','fixture',{auth:{persistSession:false},global:{fetch:async(input,init)=>{
  const url=new URL(input),path=url.pathname;
  if(path.endsWith('/current_post_items'))return reply(init,[current]);
  if(path.endsWith('/post_items'))return reply(init,[{id:'original',name:'cooked rice',portion_grams:100,portion_text:null,supersedes:null}]);
  if(path.endsWith('/jp_foods'))return reply(init,[record]);
  if(path.endsWith('/item_nutrition')){
   if(init?.method==='POST'){batch=JSON.parse(init.body);for(const row of batch)stored.set(row.post_item_id,row);return new Response(null,{status:201});}
   const filter=url.searchParams.get('post_item_id')??'',ids=filter.startsWith('in.(')?filter.slice(4,-1).split(','):[filter.replace(/^eq\./,'')];
   return reply(init,ids.map(id=>stored.get(id)).filter(Boolean));
  }
  if(path.endsWith('/posts'))return reply(init,[{caption:'',status:'processing'}]);
  if(path.includes('/rpc/'))return path.endsWith('/mark_post_ready')?Response.json(false):new Response(null,{status:204});
  throw new Error(`Unexpected request: ${path}`);
 }}});
 await recompute(db,{id:'job',post_id:'post',kind:'recompute',status:'running',payload:{}});
 assert.equal(lookups,0,'no new lookup');assert.equal(batch?.length,1);
 assert.deepEqual([batch[0].calories,batch[0].fat_g,batch[0].source_ref],[312,null,'mext:01088']);
});
