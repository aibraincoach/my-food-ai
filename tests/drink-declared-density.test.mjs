import {withLocalFoods} from './fixtures/local-foods.mjs';
import {META_API_BASE_URL} from '../src/lib/meta/client.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {parseDrinkInput} from '../src/lib/intake/post-drink.ts';
import {drinksFromItems} from '../src/lib/intake/drinks-from-items.ts';
import {teaCaffeine} from '../src/lib/intake/tea-references.ts';
test('coffee, espresso and cola tiles use their own captured volume weights',()=>{
 for(const [tile,ml,mg] of [[1,240,96],[1,350,140],[2,30,64],[2,60,127],[4,330,31],[4,500,47]])assert.equal(parseDrinkInput({tile,ml}).caffeineMg,mg,`${tile}/${ml}`);
});
test('a photo drink mass alone never becomes the same number of millilitres',()=>{
 const row=drinksFromItems([{id:'coffee',name:'Coffee',portion_grams:240,micronutrients:[{nutrientId:1057,value:96,basis:'portion'}]}])[0];assert.equal(row.ml,null);assert.equal(row.amount,96);
});
test('the separately declared brewed tea convention remains unchanged',()=>{
 for(const [id,mg] of [['tea-black',60],['tea-green',36],['tea-oolong',48]]){
  assert.equal(teaCaffeine(id,300),mg);assert.equal(parseDrinkInput({tile:3,tea_id:id}).caffeineMg,mg);
 }
});
const {readFileSync}=await import('node:fs');
const {parseFoodDetail}=await import('../src/lib/fdc/client.ts');
const {encodeCacheFood}=await import('../src/lib/fdc/cache.ts');
const {DECLARED_PORTION_FORMAT,US_FL_OZ_ML}=await import('../src/lib/nutrition/units.ts');
const {resolveDrinkVolumeNutrition}=await import('../src/lib/fdc/drink-volume-nutrition.ts');
const {postDrink}=await import('../src/lib/intake/post-drink.ts');
const {DRINK_REFERENCES}=await import('../src/lib/intake/drink-references.ts');
const records=JSON.parse(readFileSync(new URL('./fixtures/plain-drink-usda-records.json',import.meta.url),'utf8'));
const foods=records.map(r=>parseFoodDetail(r,r.fdcId));
const operation={id:'11111111-1111-4111-8111-111111111111',key:'a'.repeat(64),eatenAt:'2026-01-01T12:00:00Z'};
function fixture(food,authorLocale){let saved;return {get saved(){return saved},from(table){if(table==='posts')return{update(){return this},eq(){return this},is(){return this},select(){return this},async maybeSingle(){return{data:{render_time_zone:'UTC'},error:null}}};assert.equal(table,'fdc_cache','no other database action before save');let key;return{select(){return this},eq(_c,v){key=v;return this},abortSignal(){return this},async maybeSingle(){assert.equal(key,`fdc-detail-v2:${food.fdcId}`);return{data:{fetched_at:new Date().toISOString(),response:{kind:'fdc-detail-v2',fdcId:food.fdcId,declaredPortionFormat:DECLARED_PORTION_FORMAT,payload:encodeCacheFood(food)}},error:null}}}},async rpc(name,args){assert.equal(name,'publish_authored_post');assert.equal(args.p_kind,'drink');assert.equal(args.p_author_locale,authorLocale);assert.equal(args.p_args.p_user_id,'owner');assert.equal(args.p_args.p_operation_id,operation.id);assert.equal(args.p_args.p_request_key,operation.key);assert.equal(args.p_args.p_render_zone,'UTC');saved=args.p_args;return{data:'drink',error:null}}};}
for(const authorLocale of ['en','ja'])for(const [id,tile,ml,grams,kcal,caffeine] of [['coffee',1,240,29.6,1,40],['espresso',2,60,29.6,9,212],['cola',4,330,30.7,42,9]])test(`${authorLocale} ${id} tile publication and photo volume use its actual captured record`,async()=>{
 const food=foods.find(f=>f.fdcId===DRINK_REFERENCES[id].fdcId),db=fixture(food,authorLocale),priorFetch=globalThis.fetch,priorError=console.error;
 globalThis.fetch=async()=>{throw Error('No network/USDA/model request permitted')};console.error=()=>{};
 try{
  const photo=await resolveDrinkVolumeNutrition(db,{...food,declaredPortions:undefined},ml);
  assert.ok(Math.abs(photo.grams-ml/US_FL_OZ_ML*grams)<1e-9);
  assert.ok(Math.abs(photo.scaled.calories-ml/US_FL_OZ_ML*grams*kcal/100)<1e-9);
  assert.ok(Math.abs(photo.scaled.micronutrients.find(n=>n.nutrientId===1057).value-ml/US_FL_OZ_ML*grams*caffeine/100)<1e-9);
  await postDrink(db,'owner',parseDrinkInput({tile,ml}),'UTC',operation,authorLocale);
  assert.equal(db.saved.p_caffeine_mg,Math.round(photo.scaled.micronutrients.find(n=>n.nutrientId===1057).value));
  assert.equal(db.saved.p_nutrition.calories,photo.scaled.calories);
  assert.equal(db.saved.p_nutrition.portion_unit,"ml","volume-only item never stores ml as grams");
  assert.equal(db.saved.p_nutrition.source_ref,String(food.fdcId));
  assert.equal(db.saved.p_ml,ml);assert.equal(db.saved.p_eaten_at,operation.eatenAt);
  for(const [stored,scaled] of [['calories','calories'],['protein_g','proteinG'],['carbs_g','carbsG'],['fat_g','fatG'],['fibre_g','fibreG'],['sugar_g','sugarG'],['sodium_mg','sodiumMg']])assert.equal(db.saved.p_nutrition[stored],photo.scaled[scaled],stored+' unchanged for '+authorLocale);
 }finally{globalThis.fetch=priorFetch;console.error=priorError}
});
test('a reference without its own volume portion stays unknown and cannot back a tile',async()=>{
 const food={...foods[0],declaredPortions:[]},db=fixture(food,'ja');
 const volume=await resolveDrinkVolumeNutrition(db,food,240);
 assert.equal(volume.grams,null);assert.equal(volume.scaled.calories,null);
 assert.ok(volume.scaled.micronutrients.every(n=>n.value===null));
 await assert.rejects(postDrink(db,'owner',parseDrinkInput({tile:1}),'UTC',operation,'ja'),/no verified volume portion/);
 assert.equal(db.saved,undefined);
});
test('no captured reference or model density is invented for a volume estimate; native ml basis remains valid',async()=>{
 const volume=await resolveDrinkVolumeNutrition({}, {...foods[0],fdcId:0,approximation:{kind:'estimate',basis:'coffee estimate'}},240);
 assert.equal(volume.grams,null);assert.equal(volume.scaled.calories,null);
 const native=await resolveDrinkVolumeNutrition({}, {...foods[0],dataType:'Branded',servingSize:100,servingSizeUnit:'ml'},240);
 assert.equal(native.grams,null);assert.equal(native.scaled.calories,2.4);
});
const {persistAnalysis}=await import('../src/lib/pipeline/persist.ts');
for(const hasPortion of [true,false])test(`actual photo persistence ${hasPortion?'derives mass from its selected record':'stores unknown nutrition without a declared volume portion'}`,async()=>{
 const food={...foods[0],declaredPortions:hasPortion?foods[0].declaredPortions:[]},saved=[];
 const admin={from(table){let key;const q={select(){return q},eq(_c,v){key=v;return q},abortSignal(){return q},async single(){return{data:{caption:'Coffee'},error:null}},async maybeSingle(){assert.equal(table,'fdc_cache');assert.equal(key,'fdc-search-v4:coffee');return{data:{fetched_at:new Date().toISOString(),response:{kind:'fdc-search-v4',query:'coffee',payload:{foods:[encodeCacheFood(food)]}}},error:null}}};return q},async rpc(name,args){if(name==='persist_analysis_with_facts')saved.push(args);return{data:false,error:null,status:200}}};withLocalFoods(admin,[{...food,foodPortions:hasPortion?records[0].foodPortions:[]}]);
 const original=globalThis.fetch;
 globalThis.fetch=async(input,init)=>{const u=new URL(input);if(u.hostname==='trace.invalid')return new Response(null,{status:201});assert.equal(u.href,`${META_API_BASE_URL}/responses`,'only the configured model endpoint is scripted; no USDA/network collection');assert.equal(JSON.parse(init.body).text.format.name,'search_query');return Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({id:'171890',query:null,query_food:null,reason:'scripted captured match'})}]}],usage:{input_tokens:1,output_tokens:1}})};
 try{
  await persistAnalysis(admin,{postId:'post',userId:'owner',regions:[],captionOnly:[{name:'Coffee',portionText:'240 ml',portionGrams:240,confidence:1}],summary:'',needsInput:{short:'Not ready',question:'fixture'},photoWidth:0,photoHeight:0});
  assert.equal(saved.length,1);const row=saved[0].p_items[0];
  assert.equal(row.portion_grams,hasPortion?240/US_FL_OZ_ML*29.6:null);
  assert.equal(row.nutrition.calories,hasPortion?row.portion_grams/100:null);
 }finally{globalThis.fetch=original}
});
test('the three approved brewed-tea identities retain their declared convention in photo volume resolution',async()=>{
 const {TEA_REFERENCES}=await import('../src/lib/intake/tea-references.ts');
 for(const r of Object.values(TEA_REFERENCES)){
  const tea={fdcId:r.fdcId,description:r.description,dataType:'SR Legacy',declaredPortions:[],foodNutrients:[{nutrientId:1057,nutrientName:'Caffeine',unitName:'MG',value:r.caffeinePer100g}]};
  const result=await resolveDrinkVolumeNutrition({},tea,300);
  assert.equal(result.grams,300*r.gramsPerMl);
  assert.equal(result.scaled.micronutrients[0].value,teaCaffeine(r.id,300));
 }
});

test('ml tokens in non-drink foods do not replace a usable gram portion',async()=>{
 const {matchedDrinkVolume}=await import('../src/lib/fdc/drink-volume-nutrition.ts');
 for(const [name,category] of [['Miso soup','Soups, sauces, and gravies'],['Tomato sauce','Vegetables and Vegetable Products'],['Coffee cake','Baked Products']])assert.equal(matchedDrinkVolume(name,'250 ml',category),null);
 assert.equal(matchedDrinkVolume('Coffee','240 ml','Coffee'),240);
 assert.equal(matchedDrinkVolume('Whole milk','250 ml','Dairy and Egg Products'),250);
});

test('a fresh grams-only drink retains fluid through its own declared mass/volume pair',async()=>{
 const {resolveMatchedDrinkNutrition}=await import('../src/lib/fdc/drink-volume-nutrition.ts');
 const food=foods.find(f=>f.fdcId===DRINK_REFERENCES.cola.fdcId),grams=342.569864;
 const result=await resolveMatchedDrinkNutrition({},food,'Cola',`${grams} g`,grams);
 const expectedMl=grams/30.7*US_FL_OZ_ML;
 assert.equal(result.grams,grams);assert.equal(result.scaled.calories,42*(grams/100));
 assert.ok(Math.abs(Number(/\((.+) ml\)/.exec(result.portionText)[1])-expectedMl)<1e-9);
 assert.equal(drinksFromItems([{id:'cola',name:'Cola',portion_grams:grams,portion_text:result.portionText,micronutrients:result.scaled.micronutrients}])[0].ml,Math.round(expectedMl));
 assert.equal(await resolveMatchedDrinkNutrition({}, {...food,declaredPortions:[]},'Cola','330 g',330),null,'no declared pair leaves fluid unknown, never1:1');
 assert.equal(await resolveMatchedDrinkNutrition({}, {...food,foodCategory:'Baked Products'},'Coffee cake','330 g',330),null);
});

for(const hasPortion of [true,false])test(`actual sync of a retained grams-only drink ${hasPortion?'recovers fluid from its selected pair':'keeps fluid unknown without a pair'}`,async()=>{
 const {syncItemDrinks}=await import('../src/lib/intake/sync-item-drinks.ts');
 const food={...foods[2],declaredPortions:hasPortion?foods[2].declaredPortions:[]},grams=342.569864;
 const nutrition={post_item_id:'cola',calories:42*(grams/100),protein_g:0,carbs_g:35,fat_g:0,fibre_g:0,sugar_g:35,sodium_mg:0,micronutrients:[{nutrientId:1057,value:31,basis:'portion'}],source_ref:String(food.fdcId),food_category:'Soft drinks'};
 let rows;
 const db={from(table){let key;const q={select(){return q;},eq(_column,value){key=value;return q;},order(){return q;},in(){return q;},abortSignal(){return q;},async maybeSingle(){assert.equal(table,'fdc_cache');assert.equal(key,`fdc-detail-v2:${food.fdcId}`);return{data:{fetched_at:new Date().toISOString(),response:{kind:'fdc-detail-v2',fdcId:food.fdcId,declaredPortionFormat:DECLARED_PORTION_FORMAT,payload:encodeCacheFood(food)}},error:null};},then(fn){assert.ok(['current_post_items','item_nutrition'].includes(table));return Promise.resolve({data:table==='current_post_items'?[{id:'cola',name:'Cola',portion_grams:grams,portion_text:'one can',source:'model'}]:[nutrition],error:null}).then(fn);}};return q;},async rpc(name,args){assert.equal(name,'sync_item_drinks');rows=args.p_rows;return{error:null};}};
 await syncItemDrinks(db,'post');
 if(hasPortion){assert.equal(rows.length,1);assert.equal(rows[0].ml,330);assert.equal(rows[0].amount,31);}else{assert.equal(rows.length,1);assert.equal(rows[0].ml,null);assert.equal(rows[0].amount,31);}
 assert.equal(nutrition.calories,42*(grams/100),'stored nutrition stays intact');
});

const {resolvePortionNutrition}=await import('../src/lib/nutrition/portion.ts');
const {scaleNutrition}=await import('../src/lib/fdc/nutrients.ts');
const {traceContext}=await import('../src/lib/trace/context.ts');
for(const food of foods)test('stored NULL-author post retains '+food.fdcId+' without creation or reselection',async()=>{
 const post={id:'stored-null-post',author_locale:null},grams=100,n=scaleNutrition(food,grams);
 const old={id:'old',post_id:post.id,name:food.description,portion_grams:grams,portion_text:'100 g',supersedes:null};
 const original={post_item_id:old.id,calories:n.calories,protein_g:n.proteinG,carbs_g:n.carbsG,fat_g:n.fatG,fibre_g:n.fibreG,sugar_g:n.sugarG,sodium_mg:n.sodiumMg,micronutrients:n.micronutrients,source_ref:n.sourceRef,food_category:n.foodCategory,record_description:n.recordDescription,record_data_type:n.recordDataType,resolution:null,name_ja:null};
 const tables=[],db={from(table){tables.push(table);assert.ok(['post_items','item_nutrition'].includes(table),'no supplier cache/search');const q={select(){return q;},eq(key,value){if(key==='post_id')assert.equal(value,post.id);return q;},maybeSingle:async()=>({data:table==='post_items'?old:original,error:null})};return q;},rpc(){throw Error('Stored NULL author must not call any creation RPC');}};
 const fetcher=globalThis.fetch;globalThis.fetch=async()=>{throw Error('No provider or database transport in stored-retention control');};
 try{
  assert.equal(post.author_locale,null);
  const retained=await traceContext.run({postId:post.id,traceRows:[]},()=>resolvePortionNutrition(db,post.id,old.id,old.name,200,'200 g'));
  assert.equal(retained.source_ref,String(food.fdcId));assert.equal(retained.resolution,null);assert.equal(retained.name_ja,null);
  for(const key of ['calories','protein_g','carbs_g','fat_g','fibre_g','sugar_g','sodium_mg'])assert.equal(retained[key],original[key]===null?null:original[key]*2,key);
  assert.deepEqual(retained.micronutrients,original.micronutrients.map(row=>({...row,value:row.value===null?null:row.value*2,basis:'portion'})));
  assert.deepEqual(tables,['post_items','item_nutrition']);
 }finally{globalThis.fetch=fetcher;}
});
