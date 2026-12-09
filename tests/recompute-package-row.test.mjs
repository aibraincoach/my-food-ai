import test from 'node:test';
import assert from 'node:assert/strict';
import {createClient} from '@supabase/supabase-js';
import {sharedPotMarker} from '../src/lib/nutrition/hot-pot.ts';

// #989: an operator re-match copied a label row that had no protein or carbs. Recompute then searched USDA for
// "Packaged food" and stored a row with no calories, so the meal lost its label's 140 kcal. A barcode, label or
// typed row is now kept as it is, and no model is asked.
for(const sourceRef of ['label','barcode:0123','barcode-own:0123'])test('recompute keeps incomplete package nutrition without a lookup: '+sourceRef,async(t)=>{
 const savedFetch=globalThis.fetch;
 // Trace storage may also use fetch when a stack is configured; only a model or USDA request counts.
 let modelCalls=0;
 globalThis.fetch=async input=>{
  const url=String(typeof input==='string'?input:input instanceof URL?input.href:input.url);
  if(/\/v1\/responses|fdc|usda/i.test(url)){modelCalls++;throw Error('No model or USDA request is expected');}
  return new Response(null,{status:204});
 };
 t.after(()=>{globalThis.fetch=savedFetch;});
 const {default:recompute,PACKAGE_SOURCE}=await import('../src/lib/worker/jobs/recompute.ts');
 for(const ref of ['label','barcode-own:0123','barcode:0123','off:08997035563414','user:typed'])assert.ok(PACKAGE_SOURCE.test(ref),ref);
 for(const ref of ['174195','estimate:Salami','unavailable:no_match',''])assert.ok(!PACKAGE_SOURCE.test(ref),ref);
 const label={calories:140,protein_g:null,carbs_g:null,fat_g:3.5,fibre_g:null,sugar_g:11,sodium_mg:115,micronutrients:[],source_ref:sourceRef,food_category:null};
 const current={id:'copy',name:'Packaged food',portion_grams:null,portion_text:'220 ml',supersedes:'original',source:'user'};
 const stored=new Map([['original',{post_item_id:'original',...label}]]);
 let batch=null,summary=null;
 const reply=(init,rows)=>(new Headers(init?.headers).get('Accept')??'').includes('vnd.pgrst.object')?Response.json(rows[0]??null):Response.json(rows);
 const db=createClient('http://127.0.0.1:1','fixture',{auth:{persistSession:false},global:{fetch:async(input,init)=>{
  const url=new URL(input);const path=url.pathname;
  if(path.endsWith('/current_post_items'))return reply(init,[current]);
  if(path.endsWith('/post_items'))return reply(init,[{id:'original',name:'Packaged food',portion_grams:null,portion_text:'220 ml',supersedes:null}]);
  if(path.endsWith('/item_nutrition')){
   if(init?.method==='POST'){batch=JSON.parse(init.body);for(const row of batch)stored.set(row.post_item_id,row);return new Response(null,{status:201});}
   const filter=url.searchParams.get('post_item_id')??'';
   const ids=filter.startsWith('in.(')?filter.slice(4,-1).split(','):[filter.replace(/^eq\./,'')];
   return reply(init,ids.map(id=>stored.get(id)).filter(Boolean));
  }
  if(path.endsWith('/posts'))return reply(init,[{caption:'',status:'processing'}]);
  if(path.endsWith('/rpc/persist_operator_rematch')){
   const body=JSON.parse(init.body);assert.deepEqual(body.p_expected,['copy']);assert.equal(body.p_items[0].portion_grams,null);
   batch=body.p_items.map(({portion_grams,...row})=>row);for(const row of batch)stored.set(row.post_item_id,row);return new Response(null,{status:204});
  }
  if(path.endsWith('/rpc/sync_item_drinks'))return new Response(null,{status:204});
  if(path.endsWith('/rpc/refresh_owned_approximation_summary')){summary=JSON.parse(init.body);return new Response(null,{status:204});}
  if(path.endsWith('/rpc/results_card_snapshot'))return Response.json(null);
  if(path.endsWith('/rpc/mark_post_ready'))return Response.json(false);
  if(path.endsWith('/rpc/refresh_operator_saved_meal'))return Response.json(0);
  throw new Error(`Unexpected request: ${path}`);
 }}});
 await recompute(db,{id:'operator-job',post_id:'post',kind:'recompute',status:'running',payload:{operator:'rematch'}});
 assert.equal(modelCalls,0);
 assert.ok(batch,'recompute writes the copy its nutrition');
 assert.equal(batch.length,1);
 assert.equal(batch[0].post_item_id,'copy');
 assert.equal(batch[0].calories,140);
 assert.equal(batch[0].fat_g,3.5);
 assert.equal(batch[0].source_ref,sourceRef);
 assert.deepEqual(summary.p_expected,[{id:'copy',source_ref:sourceRef}]);
});

for(const grams of [null,0,'0','5'])test('shared rematch preserves only historical provenance for the same unknown or measured grams: '+grams,async t=>{
 const savedFetch=globalThis.fetch;
 globalThis.fetch=async()=>new Response(null,{status:204});
 t.after(()=>{globalThis.fetch=savedFetch;});
 const {default:recompute}=await import('../src/lib/worker/jobs/recompute.ts');
 const current={id:'copy',name:'Broth',portion_grams:grams,portion_text:'shared bowl',supersedes:null,created_at:'2026-01-02T00:00:00Z'};
 const historical=[null,0,5].map(value=>({name:'Broth',portion_text:'shared bowl',portion_grams:value,item_nutrition:{source_ref:'history:'+value,calories:10+Number(value),micronutrients:[]}}));
 let written;
 const reply=(init,rows)=>(new Headers(init?.headers).get('Accept')??'').includes('vnd.pgrst.object')?Response.json(rows[0]??null):Response.json(rows);
 const db=createClient('http://127.0.0.1:1','fixture',{auth:{persistSession:false},global:{fetch:async(input,init)=>{
  const path=new URL(input).pathname;
  if(path.endsWith('/current_post_items'))return reply(init,[current]);
  if(path.endsWith('/posts'))return reply(init,[{caption:'Hot pot',status:'processing'}]);
  if(path.endsWith('/post_items'))return reply(init,historical);
  if(path.endsWith('/item_nutrition'))return reply(init,written?[written]:[]);
  if(path.endsWith('/rpc/persist_operator_rematch')){
   const body=JSON.parse(init.body);assert.deepEqual(body.p_expected,['copy']);
   assert.equal(body.p_items.length,1);written=body.p_items[0];return new Response(null,{status:204});
  }
  if(path.endsWith('/rpc/sync_item_drinks')||path.endsWith('/rpc/refresh_owned_approximation_summary'))return new Response(null,{status:204});
  if(path.endsWith('/rpc/results_card_snapshot'))return Response.json(null);
  if(path.endsWith('/rpc/mark_post_ready'))return Response.json(false);
  if(path.endsWith('/rpc/refresh_operator_saved_meal'))return Response.json(0);
  throw new Error('Unexpected recompute request: '+path);
 }}});
 await recompute(db,{id:'operator-job',post_id:'post',kind:'recompute',status:'running',payload:{operator:'rematch'}});
 assert.ok(written);assert.equal(written.calories,0,'shared broth remains excluded');
 assert.equal(written.portion_grams,grams==null?null:Number(grams));
 const marker=sharedPotMarker(written.source_ref);assert.ok(marker);
 assert.equal(marker.original.source_ref,'history:'+(grams==null?'null':Number(grams)),'unknown grams must never select measured-zero history, or vice versa');
 assert.equal(marker.original.candidates,undefined,'unrelated historical rows must not create ambiguity');
});
