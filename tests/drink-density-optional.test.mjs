import {answer} from './fixtures/local-foods.mjs';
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
  return real(name.startsWith('./')?'../src/lib/pipeline/'+name.slice(2)+'.ts':name);
 },out,{...console,error(){}});return out.markReady;
}
function fixture(failSync=false){
 const calls=[];
 const stored={post_item_id:'cola',calories:100,protein_g:0,carbs_g:25,fat_g:0,fibre_g:0,sugar_g:25,sodium_mg:0,micronutrients:[{nutrientId:1057,value:20,basis:'portion'}],source_ref:'174852',food_category:'Soft drinks'};
 const db={from(table){const q={select(){return q},eq(){return q},in(){return q},order(){return q},limit(){return q},abortSignal(){return q},async maybeSingle(){return{data:null,error:null}},then(fn){return Promise.resolve({data:table==='current_post_items'?[{id:'cola',name:'Cola',portion_grams:330,portion_text:'one can'}]:table==='item_nutrition'?[stored]:[],error:null}).then(fn)}};return q},async rpc(name,args){calls.push({name,args});return{data:name==='mark_post_ready',error:name==='sync_item_drinks'&&failSync?{message:'storage unavailable'}:null,status:failSync?503:200}}};return{db,calls};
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
test('zero alcohol preserves known caffeine in a valid intake kind with or without fluid',async()=>{
 const {drinksFromItems}=await import('../src/lib/intake/drinks-from-items.ts');
 for(const portion_text of ['one cup','200 ml']){
  const row=drinksFromItems([{id:'cocktail',name:'Coffee cocktail',food_category:'liquor and cocktails',portion_grams:200,portion_text,micronutrients:[{nutrientId:1018,value:0,unitName:'G',basis:'portion'},{nutrientId:1057,value:20,basis:'portion'}]}])[0];
  assert.equal(row.kind,'caffeine');assert.equal(row.amount,20);assert.equal(row.alcoholG,0);assert.equal(row.ml,portion_text==='200 ml'?200:null);
 }
});
test('actual desktop search shows unavailable fluid rather than the aggregate zero',async()=>{
 const {englishIntl}=await import('./fixtures/english-intl.mjs');
 const totals=await import('../src/lib/nutrition/totals.ts'),format=await import('../src/i18n/format.ts');
 const {photoDrinkVolume}=await import('../src/lib/intake/drink-volume.ts');
 const {summaryLine}=await import('../src/lib/posts/summary-line.ts');
 const {tokens}=await import('../src/lib/theme/tokens.ts');
 const post={id:'post',caption:'Cola',eaten_at:'2026-12-09T12:00:00Z',kind:'drink',status:'ready',items:[{id:'cola',name:'Cola',portion_grams:330,portion_text:'one can',calories:100,protein_g:0,carbs_g:25,fat_g:0,micronutrients:[]}],itemDrinks:[{post_item_id:'cola',label:'Cola',ml:null,caffeineMg:20}],drink:{source:'item',kind:'caffeine',label:'Cola',ml:0,fluidUnknown:true,caffeineMg:20,totalMl:0,drinksMl:0,foodMl:0}};
 const out={},jsx={jsx:(type,props)=>({type,props}),jsxs:(type,props)=>({type,props})};let state=0;
 const code=ts.transpileModule(readFileSync('src/components/SearchBox.tsx','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
 new Function('require','exports',code)(name=>{
  if(name==='@/i18n/api-error-text')return{useApiFailureText:()=>()=>''};
  if(name==='@/lib/search/client')return{readMealSearch:async()=>{throw Error('Search effect not used by presentation fixture');}};
  if(name==='react')return{useState:value=>[state++===1?[post]:typeof value==='function'?value():value,()=>{}],useEffect(){},useCallback:fn=>fn,useRef:()=>({current:null})};
  if(name==='react/jsx-runtime')return jsx;
  if(name==='next-intl')return englishIntl;
  if(name==='@/i18n/format')return format;
  if(name==='@/lib/nutrition/totals')return totals;
  if(name==='@/lib/nutrition/app-name')return real('../src/lib/nutrition/app-name.ts');
  if(name==='@/lib/intake/drink-volume')return{photoDrinkVolume};
  if(name==='@/lib/posts/summary-line')return{summaryLine};
  if(name==='@/lib/theme/tokens')return{tokens};
  if(name==='next/link'||name.startsWith('@/components/')||name==='./LiveNutritionCard')return{default:()=>null,Icon:()=>null};
  throw Error('Unexpected search dependency '+name);
 },out);
 const text=node=>typeof node==='string'?node:typeof node==='number'?String(node):!node?'':Array.isArray(node)?node.map(text).join(''):text(node.props?.children);
 const rendered=text(out.default({}));assert.match(rendered,/volume unavailable/);assert.doesNotMatch(rendered,/\b0 ml/);
});
for(const status of [404,503])test('fresh measured drink keeps selected nutrition when optional detail returns '+status,async t=>{
 const {parseFoodDetail}=await import('../src/lib/fdc/client.ts');
 const {resolveFreshNutrition}=await import('../src/lib/nutrition/fresh-match.ts');
 const food=parseFoodDetail(JSON.parse(readFileSync('tests/fixtures/plain-drink-usda-records.json','utf8'))[0],171890);food.declaredPortions=undefined;
 const db={from(){const q={select(){return q},eq(){return q},abortSignal(){return q},async maybeSingle(){return{data:null,error:null}},in(){return q},limit:()=>answer([])};return q;}};
 t.mock.method(globalThis,'fetch',async(input)=>new URL(input).hostname==='trace.invalid'?new Response(null,{status:201}):new Response('unavailable',{status,headers:{'retry-after':'120'}}));
 const result=await resolveFreshNutrition(db,{name:'Coffee',portionGrams:240,portionText:'one cup'},{caption:'Coffee',names:['Coffee']},new AbortController().signal,null,async()=>({food,unavailable:null,resolution:null}));
 assert.equal(result.grams,240);assert.equal(result.portionText,'one cup');assert.equal(result.nutrition.calories,2.4);assert.equal(result.nutrition.source_ref,'171890');
});
test('retained beverage category survives a category-less detail without rewriting supplier facts',async()=>{
 const {parseFoodDetail}=await import('../src/lib/fdc/client.ts');
 const {encodeCacheFood}=await import('../src/lib/fdc/cache.ts');
 const {DECLARED_PORTION_FORMAT}=await import('../src/lib/nutrition/units.ts');
 const food=parseFoodDetail(JSON.parse(readFileSync('tests/fixtures/plain-drink-usda-records.json','utf8'))[2],174852);delete food.foodCategory;
 const nutrition={post_item_id:'sprite',calories:100,protein_g:0,carbs_g:25,fat_g:0,fibre_g:0,sugar_g:25,sodium_mg:0,micronutrients:[{nutrientId:1057,value:20,basis:'portion'}],source_ref:'174852',food_category:'Soft drinks'};let rows;
 const db={from(table){const q={select(){return q},eq(){return q},in(){return q},order(){return q},abortSignal(){return q},async maybeSingle(){return{data:{fetched_at:new Date().toISOString(),response:{kind:'fdc-detail-v2',fdcId:food.fdcId,declaredPortionFormat:DECLARED_PORTION_FORMAT,payload:encodeCacheFood(food)}},error:null}},then(fn){return Promise.resolve({data:table==='current_post_items'?[{id:'sprite',name:'Sprite',portion_grams:330,portion_text:'one can'}]:[nutrition],error:null}).then(fn)}};return q},async rpc(name,args){assert.equal(name,'sync_item_drinks');rows=args.p_rows;return{error:null};}};
 await syncItemDrinks(db,'post');assert.equal(rows.length,1);assert.ok(rows[0].ml>0);assert.equal(rows[0].amount,20);assert.equal(nutrition.food_category,'Soft drinks');assert.equal(food.foodCategory,undefined);
});
test('optional grams enrichment still propagates cancellation and explicit ml never falls back to guessed grams',async t=>{
 const {resolveMatchedDrinkNutrition}=await import('../src/lib/fdc/drink-volume-nutrition.ts');
 const food={fdcId:77,description:'Coffee',dataType:'Foundation',foodCategory:'Coffee',foodNutrients:[{nutrientId:1008,value:1,unitName:'KCAL'}]};
 const db={from(){const q={select(){return q},eq(){return q},abortSignal(){return q},async maybeSingle(){return{data:null,error:null}},in(){return q},limit:()=>answer([])};return q;}};
 const controller=new AbortController();t.mock.method(globalThis,'fetch',async()=>{controller.abort(new DOMException('cancelled','AbortError'));throw controller.signal.reason;});
 await assert.rejects(resolveMatchedDrinkNutrition(db,food,'Coffee','one cup',240,null,controller.signal),{name:'AbortError'});
 t.mock.method(globalThis,'fetch',async()=>new Response('unavailable',{status:404}));
 const missing=await resolveMatchedDrinkNutrition(db,food,'Coffee','240 ml',240);assert.equal(missing.grams,null);assert.equal(missing.scaled.calories,null);assert.equal(missing.portionText,'240 ml');
 t.mock.method(globalThis,'fetch',async()=>new Response('unavailable',{status:503,headers:{'retry-after':'120'}}));
 await assert.rejects(resolveMatchedDrinkNutrition(db,food,'Coffee','240 ml',240),/retained food/);
 t.mock.method(globalThis,'fetch',async()=>{throw new TypeError('offline')});
 await assert.rejects(resolveMatchedDrinkNutrition(db,food,'Coffee','240 ml',240),error=>error.message==='fdc: food database request failed.'&&error.cause?.message==='offline');
 await assert.rejects(resolveMatchedDrinkNutrition(db,food,'Coffee','240 ml',240,null,controller.signal),{name:'AbortError'});
 t.mock.method(globalThis,'fetch',async()=>Response.json({bad:true}));
 await assert.rejects(resolveMatchedDrinkNutrition(db,food,'Coffee','240 ml',240),error=>error.status===502);
 const cacheFailure={from(){const q={select(){return q},eq(){return q},abortSignal(){return q},async maybeSingle(){return{data:null,error:{message:'missing cache relation'},status:404}}};return q;}};
 await assert.rejects(resolveMatchedDrinkNutrition(cacheFailure,food,'Coffee','240 ml',240),error=>error.status===404&&error.message==='Retained food cache could not be read.');
});
test('unknown alcohol fluid does not erase the known non-alcoholic fluid summary',async()=>{
 const {summaryLine}=await import('../src/lib/posts/summary-line.ts');const {nutritionTranslator}=await import('../src/i18n/nutrition.ts');
 const food={id:'rice',name:'Rice',portion_grams:100,calories:130,protein_g:2,carbs_g:28,fat_g:0,micronutrients:[]};
 const drinks=[{kind:'water',label:'Water',ml:250,caffeineMg:0},{kind:'alcohol',label:'Rum',ml:null,caffeineMg:0,alcoholG:10}];
 const summary=summaryLine({items:[food],itemDrinks:drinks},nutritionTranslator('en'),'en');assert.match(summary,/250 ml/);assert.doesNotMatch(summary,/unavailable ml/);
 const unknown=summaryLine({items:[food],itemDrinks:[{kind:'caffeine',label:'Cola',ml:null,caffeineMg:20}]},nutritionTranslator('en'),'en');assert.match(unknown,/unavailable ml/);assert.match(unknown,/20 mg/);
});

test('fresh explicit volume publishes unknown nutrition when its selected detail is missing',async t=>{
 const {parseFoodDetail}=await import('../src/lib/fdc/client.ts');
 const {resolveFreshNutrition}=await import('../src/lib/nutrition/fresh-match.ts');
 const food=parseFoodDetail(JSON.parse(readFileSync('tests/fixtures/plain-drink-usda-records.json','utf8'))[0],171890);food.declaredPortions=undefined;
 const db={from(){const q={select(){return q},eq(){return q},abortSignal(){return q},async maybeSingle(){return{data:null,error:null}},in(){return q},limit:()=>answer([])};return q;}};
 t.mock.method(globalThis,'fetch',async(input)=>new URL(input).hostname==='trace.invalid'?new Response(null,{status:201}):new Response('missing',{status:404}));
 const result=await resolveFreshNutrition(db,{name:'Coffee',portionGrams:240,portionText:'240 ml'},{caption:'Coffee',names:['Coffee']},new AbortController().signal,null,async()=>({food,unavailable:null,resolution:null}));
 assert.equal(result.grams,null);assert.equal(result.portionText,'240 ml');assert.equal(result.nutrition.calories,null);assert.equal(result.nutrition.protein_g,null);
});
