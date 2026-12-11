import test from 'node:test';
import assert from 'node:assert/strict';
import {servedRemainderItems} from '../src/lib/pipeline/served-remainder.ts';
import {remainderRule} from '../src/lib/pipeline/remainder-rule.ts';
import {failureMessageKey} from '../src/lib/worker/failure-message.ts';
const food={id:'current',name:'Toast',source:'model',portion_grams:60,not_eaten_grams:40,not_eaten_calories:80,calories:120,protein_g:6,carbs_g:12,fat_g:3,fibre_g:null,sugar_g:null,sodium_mg:null,micronutrients:[],source_ref:'123',portion_text:'60 g',box:null,mask_path:null};
const forbidden={from(){assert.fail('Positive consumed density needs no database or reference call');}};
test('each snapshot restores the served basis instead of compounding earlier deductions',async()=>{
 const [served]=await servedRemainderItems(forbidden,'post',[food]);
 assert.equal(served.portion_grams,100);assert.equal(served.calories,200);assert.equal(served.protein_g,10);assert.equal(served.not_eaten_grams,null);
 const current={...food,portion_grams:20,not_eaten_grams:80,calories:40,protein_g:2,carbs_g:4,fat_g:1};
 const [again]=await servedRemainderItems(forbidden,'post',[current]);assert.equal(again.portion_grams,100);assert.equal(again.calories,200);assert.equal(again.protein_g,10);
 const rule=remainderRule(again.portion_grams,{remaining_grams:30,total_count:null,remaining_count:null,unit:null});assert.equal(rule.consumedGrams,70);assert.equal(rule.notEatenGrams,30);
});
test('fully uneaten food restores retained same-food macros, unknowns and identity without provider calls',async()=>{
 const calls=[];const db={from(table){assert.equal(table,'post_items');const q={select(){return q;},eq(k,v){calls.push([k,v]);return q;},abortSignal(){return q;},async maybeSingle(){return{data:{id:'original',name:'Toast',portion_grams:100,supersedes:null,item_nutrition:{...food,calories:200,protein_g:10,carbs_g:20,fat_g:5}},error:null};}};return q;}};
 const [served]=await servedRemainderItems(db,'owned-post',[{...food,portion_grams:0,not_eaten_grams:100,calories:0,protein_g:0,carbs_g:0,fat_g:0,supersedes:'original'}]);
 assert.equal(served.id,'current');assert.equal(served.calories,200);assert.equal(served.protein_g,10);assert.equal(served.fibre_g,null);assert.deepEqual(calls,[['post_id','owned-post'],['id','original']]);
 await assert.rejects(servedRemainderItems(forbidden,'post',[{...food,portion_grams:0,not_eaten_grams:100,supersedes:null}]),/unavailable/);
});
test('excess and invalid leftovers refuse rather than silently count; accepted grams remain within serving',()=>{
 const estimate={total_count:null,remaining_count:null,unit:null};
 for(const remaining_grams of [-1,101,NaN,Infinity])assert.throws(()=>remainderRule(100,{...estimate,remaining_grams}),/Invalid/);
 assert.throws(()=>remainderRule(.7,{...estimate,remaining_grams:.7,total_count:1,remaining_count:1,unit:'piece'}),/leftovers_quantity_unrepresentable/);
 assert.throws(()=>remainderRule(10,{...estimate,remaining_grams:1.4}),/leftovers_quantity_unrepresentable/);
 const row=remainderRule(.7,{...estimate,remaining_grams:0});assert.equal(row.notEatenGrams,0);assert.equal(row.consumedGrams,.7);
 assert.throws(()=>remainderRule(2147483648,{...estimate,remaining_grams:2147483648}),/leftovers_quantity_unrepresentable/);
 assert.throws(()=>remainderRule(10,{...estimate,remaining_grams:1,total_count:1,remaining_count:1,unit:'piece'}),/leftovers_photo_mismatch/);
 assert.throws(()=>remainderRule(10,{...estimate,remaining_grams:1,total_count:1,remaining_count:0,unit:'piece'}),/leftovers_photo_mismatch/);
 assert.equal(remainderRule(10,{...estimate,remaining_grams:10,total_count:1,remaining_count:1,unit:'piece'}).consumedGrams,0);
 assert.equal(failureMessageKey('leftovers_quantity_unrepresentable'),'failureLeftoversQuantity');
 assert.equal(failureMessageKey('leftovers_photo_mismatch'),'failureLeftoversMismatch');
});
test('actual leftovers reader requires affirmative same-meal and clear-photo proof before returning estimates',async()=>{
 const {readRemainder}=await import('../src/lib/meta/remainder.ts');const {isRetriable}=await import('../src/lib/worker/errors.ts');
 const priorFetch=globalThis.fetch,priorKey=process.env.MODEL_API_KEY;process.env.MODEL_API_KEY='fixture';
 const items=[{index:0,name:'Toast',grams:100}],row={index:0,remaining_grams:30,total_count:null,remaining_count:null,unit:null};
 try{
  for(const verdict of [{matches_meal:false,clear_photo:true},{matches_meal:true,clear_photo:false},{}]){
   let calls=0,traces=0;globalThis.fetch=async(input,init)=>{const path=new URL(input instanceof Request?input.url:input).pathname;const body=JSON.parse(init?.body??'{}');if(path==='/rest/v1/model_calls'){traces++;return new Response(null,{status:201});}assert.equal(path,'/v1/responses');assert.equal(body.model,'muse-spark-1.3');calls++;return Response.json({id:'fixture',status:'completed',output:[{type:'message',role:'assistant',content:[{type:'output_text',text:JSON.stringify({...verdict,items:[row]})}]}]});};
   await assert.rejects(readRemainder(new Uint8Array([1]),items),error=>error.message==='leftovers_photo_mismatch'&&error.status===422&&!isRetriable(error));assert.equal(calls,1,'mismatch does not retry a model call');assert.equal(traces,1,'the separate audit insert is not a model request');
  }
  globalThis.fetch=async(input,init)=>{const path=new URL(input instanceof Request?input.url:input).pathname;if(path==='/rest/v1/model_calls')return new Response(null,{status:201});assert.equal(path,'/v1/responses');assert.equal(JSON.parse(init?.body??'{}').model,'muse-spark-1.3');return Response.json({id:'fixture',status:'completed',output:[{type:'message',role:'assistant',content:[{type:'output_text',text:JSON.stringify({matches_meal:true,clear_photo:true,items:[row]})}]}]});};
  assert.deepEqual(await readRemainder(new Uint8Array([1]),items),[row]);
 }finally{globalThis.fetch=priorFetch;if(priorKey===undefined)delete process.env.MODEL_API_KEY;else process.env.MODEL_API_KEY=priorKey;}
});
test('fractional served quantities subtract in decimal without rounding SQL numeric precision',()=>{
 const estimate={index:0,total_count:null,remaining_count:null,unit:null};
 for(const [served,left,consumed]of[[10.3,10,.3],[10.1234567890123,10,.1234567890123],[1.0000000000000002,1,2e-16],[1.23e-5,0,1.23e-5],[10,10,0]]){
  const result=remainderRule(served,{...estimate,remaining_grams:left});assert.equal(result.consumedGrams,consumed);assert.equal(result.consumedQuantity.grams,consumed);assert.equal(result.notEatenGrams,left);
 }
 assert.notEqual(10.3-10,.3,'control retains the actual IEEE drift that SQL must reject');
 assert.throws(()=>remainderRule(1e21,{...estimate,remaining_grams:1}),/leftovers_quantity_unrepresentable/,'never round an exact decimal difference into another SQL quantity');
});
test('restoring served grams and replacing leftovers preserves exact decimal conservation',async()=>{
 assert.notEqual(.14+1,1.14,'control exposes binary addition drift');
 for(const [eaten,left,total] of [[.14,1,1.14],[.28,2,2.28],[2e-16,1,1.0000000000000002]]){
  const [served]=await servedRemainderItems(forbidden,'post',[{...food,portion_grams:eaten,not_eaten_grams:left,calories:eaten*2}]);
  assert.equal(served.portion_grams,total);
  assert.equal(served.portion_text,`${total} g`);
  const result=remainderRule(served.portion_grams,{index:0,remaining_grams:left,total_count:null,remaining_count:null,unit:null});
  assert.equal(result.consumedGrams,eaten);
  assert.equal(result.notEatenGrams,left);
 }
 await assert.rejects(servedRemainderItems(forbidden,'post',[{...food,portion_grams:1e21,not_eaten_grams:1}]),/leftovers_quantity_unrepresentable/,'never round an unrepresentable served sum');
});
test('actual reader rejects malformed target indices as retryable model failures before photo quantity bounds',async()=>{
 const {readRemainder}=await import('../src/lib/meta/remainder.ts'),{isRetriable}=await import('../src/lib/worker/errors.ts');
 const priorFetch=globalThis.fetch,priorKey=process.env.MODEL_API_KEY;process.env.MODEL_API_KEY='fixture';
 const items=[{index:0,name:'Toast',grams:10}],base={remaining_grams:5,total_count:null,remaining_count:null,unit:null};let rows,calls;
 globalThis.fetch=async(input)=>{const pathname=new URL(input instanceof Request?input.url:input).pathname;if(pathname==='/rest/v1/model_calls')return new Response(null,{status:201});assert.equal(pathname,'/v1/responses');calls++;return Response.json({id:'fixture',status:'completed',output:[{type:'message',role:'assistant',content:[{type:'output_text',text:JSON.stringify({matches_meal:true,clear_photo:true,items:rows})}]}]});};
 try{
  for(const index of [1,-1,.5,'0',null]){calls=0;rows=[{...base,index}];await assert.rejects(readRemainder(new Uint8Array([1]),items),error=>error.status===500&&isRetriable(error));assert.equal(calls,1);}
  calls=0;rows=[{...base,index:0,remaining_grams:11}];await assert.rejects(readRemainder(new Uint8Array([1]),items),error=>error.status===422&&error.message==='leftovers_photo_mismatch'&&!isRetriable(error));assert.equal(calls,1);
  calls=0;rows=[{...base,index:0,remaining_grams:5},{...base,index:0,remaining_grams:1000}];await assert.rejects(readRemainder(new Uint8Array([1]),[...items,{index:1,name:'Rice',grams:20}]),error=>error.status===500&&isRetriable(error));assert.equal(calls,1,'duplicate malformed index never becomes a photo mismatch');
 }finally{globalThis.fetch=priorFetch;if(priorKey===undefined)delete process.env.MODEL_API_KEY;else process.env.MODEL_API_KEY=priorKey;}
});
