import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
import {syncItemDrinks} from '../src/lib/intake/sync-item-drinks.ts';
const real=createRequire(import.meta.url);
function publication(){
 const out={},code=ts.transpileModule(readFileSync('src/lib/pipeline/persist.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 new Function('require','exports','console',code)(name=>{
  if(name==='@/lib/intake/sync-item-drinks')return{syncItemDrinks};
  if(name==='@/lib/media/store/write-server')return{mediaDualWriteEnabled:()=>false};
  if(name==='@/lib/trace/batch')return{flushJobTraces:async()=>{}};
  if(name==='./results-card')return{renderResultsCard:async()=>{throw Error('optional image unavailable');}};
  return real(name.startsWith('./')?'../src/lib/pipeline/'+name.slice(2)+'.ts':name);
 },out,{...console,error(){}});return out.markReady;
}
function fixture(failSync=false){
 const calls=[];
 const stored={post_item_id:'cola',calories:100,protein_g:0,carbs_g:25,fat_g:0,fibre_g:0,sugar_g:25,sodium_mg:0,micronutrients:[{nutrientId:1057,value:20,basis:'portion'}],source_ref:'174852',food_category:'Soft drinks'};
 const db={from(table){const q={select(){return q},eq(){return q},in(){return q},order(){return q},abortSignal(){return q},async maybeSingle(){return{data:null,error:null}},then(fn){return Promise.resolve({data:table==='current_post_items'?[{id:'cola',name:'Cola',portion_grams:330,portion_text:'one can'}]:table==='item_nutrition'?[stored]:[],error:null}).then(fn)}};return q},async rpc(name,args){calls.push({name,args});return{data:name==='mark_post_ready',error:name==='sync_item_drinks'&&failSync?{message:'storage unavailable'}:null,status:failSync?503:200}}};return{db,calls};
}
for(const mode of ['404','503','transport'])test('optional density '+mode+' keeps known caffeine and permits ready publication',async t=>{
 const f=fixture();t.mock.method(globalThis,'fetch',async(input)=>{if(new URL(input).hostname==='trace.invalid')return new Response(null,{status:201});if(mode==='transport')throw new TypeError('offline');return new Response('not available',{status:Number(mode),headers:{'retry-after':'120'}});});
 assert.equal(await publication()('post',f.db,'job',{notify:false,saveMeal:false}),true);
 const rows=f.calls.find(c=>c.name==='sync_item_drinks').args.p_rows;
 assert.equal(rows.length,1);assert.equal(rows[0].amount,20);assert.equal(rows[0].ml,null);assert.ok(f.calls.some(c=>c.name==='mark_post_ready'));
});
test('cancelled density enrichment never publishes and storage failures remain fatal',async t=>{
 const f=fixture(),controller=new AbortController();
 t.mock.method(globalThis,'fetch',async()=>{controller.abort(new DOMException('cancelled','AbortError'));throw controller.signal.reason;});
 await assert.rejects(syncItemDrinks(f.db,'post',controller.signal),{name:'AbortError'});assert.equal(f.calls.length,0);
 await assert.rejects(syncItemDrinks(fixture(true).db,'post'),/Drink records could not be saved/);
});
test('unknown fluid stays unknown in summaries and cards while independent facts remain',async()=>{
 const {drinksFromItems}=await import('../src/lib/intake/drinks-from-items.ts');
 const {summaryLine}=await import('../src/lib/posts/summary-line.ts');
 const {cardDataFromRow}=await import('../src/lib/pipeline/card-data.ts');
 const {nutritionTranslator}=await import('../src/i18n/nutrition.ts');
 const {cardTranslator}=await import('../src/i18n/card.ts');
 const item={id:'cola',name:'Cola',portion_grams:330,portion_text:'one can',calories:100,protein_g:0,carbs_g:25,fat_g:0,fibre_g:0,sugar_g:25,sodium_mg:0,micronutrients:[{nutrientId:1057,value:20,basis:'portion'}],food_category:'Soft drinks',source_ref:'0'};
 const projected=drinksFromItems([item]);assert.equal(projected[0].amount,20);assert.equal(projected[0].ml,null);
 const itemDrinks=[{post_item_id:item.id,label:item.name,ml:null,caffeineMg:20}];
 const tn=nutritionTranslator('en'),t=cardTranslator('en');
 const summary=summaryLine({items:[item],itemDrinks},tn,'en');assert.match(summary,/unavailable ml/);assert.match(summary,/20 mg/);assert.doesNotMatch(summary,/\b0 ml/);
 const drink={source:'item',kind:'caffeine',label:'Cola',ml:0,fluidUnknown:true,caffeineMg:20,totalMl:0,drinksMl:0,foodMl:0};
 const card=cardDataFromRow({items:[item],itemDrinks,drink},'en',{t,tn});assert.equal(card.drinkDetail,'unavailable');
 const alcohol=drinksFromItems([{...item,name:'Rum cocktail',food_category:'liquor and cocktails',micronutrients:[{nutrientId:1018,value:10,unitName:'G',basis:'portion'}]}])[0];assert.equal(alcohol.kind,'alcohol');assert.equal(alcohol.amount,10);assert.equal(alcohol.ml,null);
});
