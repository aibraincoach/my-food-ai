import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import {createRequire} from 'node:module';
import {readJapaneseName,foodSourceContext,withJapaneseNames} from '../src/lib/mext/context.ts';
import {resolveLocale} from '../src/i18n/locales.ts';
import {resolveFreshNutrition} from '../src/lib/nutrition/fresh-match.ts';
import {retainedNutrition} from '../src/lib/pipeline/leftovers.ts';
import {selectedResolution} from '../src/lib/nutrition/resolution.ts';
import {parseMextRecord} from '../src/lib/mext/record.ts';
import {importRows} from '../scripts/lib/mext-import.mjs';
const real=createRequire(import.meta.url);
function load(file,stubs){const exports={};new Function('require','exports',ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(name=>name in stubs?stubs[name]:(name.startsWith('.')?createRequire(new URL('../'+file,import.meta.url))(name):real(name)),exports);return exports;}
const sample=importRows(JSON.parse(fs.readFileSync('tests/fixtures/mext-source-sample.json','utf8')),{}).find(row=>row.food_number==='01088');

test('request locale follows cookie and weighted Accept-Language, ignoring shell and body',async()=>{
 let cookie;
 const {requestAuthorLocale,publishAuthoredPost}=load('src/lib/posts/author-locale.ts',{'server-only':{},'next/headers':{cookies:async()=>({get:()=>cookie?{value:cookie}:undefined})},'@/i18n/locales':{resolveLocale}});
 const request=new Request('https://app.invalid',{headers:{'accept-language':'ja-JP;q=0.9,en;q=0.2','x-mfa-shell-locale':'en'}});
 assert.equal(await requestAuthorLocale(request),'ja');cookie='en';assert.equal(await requestAuthorLocale(request),'en');cookie='invalid';assert.equal(await requestAuthorLocale(request),'ja');
 let call;await publishAuthoredPost({rpc:(...args)=>{call=args;}},'copy',{p_user_id:'verified'},'ja');
 assert.deepEqual(call,['publish_authored_post',{p_kind:'copy',p_args:{p_user_id:'verified'},p_author_locale:'ja'}]);
});
test('localized retrieval requires both Japanese author and Japanese script; missing does not translate',()=>{
 for(const bad of [undefined,null,'','rice','  ','米\0', '米'.repeat(161),'白\uD800','\uDC00白','白\uD800x\uDC00','白\uDC00\uD800'])assert.equal(readJapaneseName(bad),null);
 for(const locale of ['en',null,undefined,'JA'])assert.deepEqual(foodSourceContext(locale,'白飯'),{kind:'usda-only'});
 assert.deepEqual(foodSourceContext('ja','rice'),{kind:'usda-only'});
 assert.equal(readJapaneseName('白😀'),'白😀');
 assert.equal(readJapaneseName('白'.repeat(158)+'😀'),'白'.repeat(158)+'😀');
 assert.equal(readJapaneseName('白'.repeat(159)+'😀'),null);
 assert.equal(readJapaneseName('𠀀'.repeat(80)),'𠀀'.repeat(80));
 assert.equal(readJapaneseName('𠀀'.repeat(81)),null);
 assert.deepEqual(foodSourceContext('ja','白\uD800'),{kind:'usda-only'});
 assert.deepEqual(foodSourceContext('ja',' 白飯 '),{kind:'localized',locale:'ja',displayName:'白飯'});
});
test('actual identify call adds hidden name only to Japanese same-call schema; English/NULL bodies are byte identical',async()=>{
 const bodies=[];
 const payload={items:[{name:'cooked rice',name_ja:'白飯',region_index:null,portion_text:'100 g',portion_grams:100,confidence:1}],summary:'Rice',needs_input:null};
 const {identifyItems}=load('src/lib/meta/spark.ts',{'./retry404':{createResponseRetrying404:async body=>{bodies.push(body);return{status:'completed',outputText:JSON.stringify(payload),refusal:null};}},'./open-weights':{openWeightsConfigured:()=>false}});
 const run=locale=>identifyItems(null,'image/jpeg','rice',[],'',[],'','meta',locale);
 const en=await run('en'),legacy=await run(null),ja=await run('ja');
 assert.equal(JSON.stringify(bodies[0]),JSON.stringify(bodies[1]));assert.deepEqual(en,legacy);
 assert.equal('name_ja' in en.items[0],false);assert.equal(ja.items[0].name,'cooked rice');assert.equal(ja.items[0].name_ja,'白飯');assert.equal(bodies.length,3,'one identify call each');
 assert.equal(bodies[0].text.format.schema.properties.items.items.properties.name_ja,undefined);
 assert.deepEqual(bodies[2].text.format.schema.properties.items.items.properties.name_ja,{type:['string','null']});
 payload.items[0].name_ja='rice';assert.equal('name_ja' in (await run('ja')).items[0],false);
 payload.items[0].name_ja=null;assert.equal('name_ja' in (await run('ja')).items[0],false);
 payload.items[0].name_ja='白\uD800';assert.equal('name_ja' in (await run('ja')).items[0],false,'malformed optional Unicode never reaches JSONB');
});
test('schema extension never mutates the English correction/identify contract',()=>{
 const base={properties:{items:{items:{properties:{name:{type:'string'}},required:['name']}}}};
 assert.equal(withJapaneseNames(base,'en'),base);assert.equal(withJapaneseNames(base,null),base);
 assert.deepEqual(withJapaneseNames(base,'ja').properties.items.items.required,['name','name_ja']);assert.deepEqual(base.properties.items.items.required,['name']);
});
test('real fresh nutrition scales MEXT and stores the hidden key without changing English item name',async()=>{
 const food=parseMextRecord(sample);assert.ok(food);
 let context,options;
 const match=async(_name,_caption,_signal,o,c)=>{options=o;context=c;return{food:null,reference:{source:'mext',food:{...food,closest:false}},unavailable:null,resolution:selectedResolution('cooked rice','mext:01088')};};
 const result=await resolveFreshNutrition({}, {name:'cooked rice',name_ja:'白飯',portionText:'150 g',portionGrams:150},{caption:'rice',names:['cooked rice']},new AbortController().signal,null,match,'ja');
 assert.equal(result.nutrition.calories,234);assert.equal(result.nutrition.source_ref,'mext:01088');assert.equal(result.nutrition.name_ja,'白飯');assert.equal(result.nutrition.resolution.name,'cooked rice');assert.deepEqual(context,{kind:'localized',locale:'ja',displayName:'白飯'});assert.equal(options.approximate,true);assert.equal(options.portionText,'150 g');
 assert.equal(retainedNutrition({...result.nutrition,name:'cooked rice'}).name_ja,'白飯');
});
test('contextual matcher delegates English/NULL to exact USDA cache and separates localized names',async()=>{
 const calls=[],references=[],reuses=[];
 const usda={food:{fdcId:7,description:'Rice',foodNutrients:[]},unavailable:null,resolution:null};
 const {createMealReferenceMatcher}=load('src/lib/mext/meal-match.ts',{
  '@/lib/fdc/match':{resolveFoodMatchDetailed:async(...args)=>{calls.push(args);return usda;},traceNutritionReuse:async(...args)=>reuses.push(args)},
  '@/lib/mext/resolve':{resolveFoodReference:async(...args)=>{references.push(args);return{reference:{source:'usda',food:usda.food},unavailable:null,resolution:null};}}
 });
 const match=createMealReferenceMatcher({}),signal=new AbortController().signal;
 const a=await match('rice','caption',signal,{},foodSourceContext('en','白飯'));
 const b=await match('rice','caption',signal,{},foodSourceContext(null,'白飯'));
 assert.equal(a,usda);assert.equal(b,usda);assert.equal(calls.length,1);assert.equal(reuses.length,1);assert.equal(references.length,0);
 await match('rice','caption',signal,{},foodSourceContext('ja','白飯'));
 await match('rice','caption',signal,{},foodSourceContext('ja','米飯'));
 assert.equal(references.length,2);assert.equal(references[0][1],'rice');assert.equal(references[0][2].displayName,'白飯');
});

test('actual correction uses its same-call Japanese name on fresh matching, and never the prior name on a changed item',async()=>{
 const calls=[],bodies=[];
 const food={fdcId:7,description:'Rice',dataType:'SR Legacy',foodNutrients:[{nutrientId:1008,nutrientName:'Energy',value:130,unitName:'KCAL'}]};
 const payload={items:[{name:'cooked rice',name_ja:'白飯',portion_text:'100 g',portion_grams:100,region_index:null,keep:null}],reply:'Updated.',needs_input:null};
 const {replayCorrection}=load('src/lib/worker/jobs/correct.ts',{
  '@/lib/meta/client':{...real('../src/lib/meta/client.ts'),createResponse:async body=>{bodies.push(body);return{status:'completed',outputText:JSON.stringify(payload)};}},
  '@/lib/mext/meal-match':{createMealReferenceMatcher:()=>async(...args)=>{calls.push(args);return{food,unavailable:null,resolution:null};}}
 });
 let locale='ja';
 const db={from(table){const q={select(){return q;},eq(){return q;},order(){return q;},limit(n){assert.equal(n,8);return q;},abortSignal(){return q;},single:async()=>({data:{author_locale:locale,caption:'rice'},error:null}),then(fn){return Promise.resolve({data:table==='post_media'?[]:null,error:null}).then(fn);}};return q;}};
 const run=()=>replayCorrection(db,'p',[],[{id:'c',author:'user',body:'rice',created_at:'2026-12-01'}]);
 const ja=await run();assert.equal(ja.rows[0].nutrition.name_ja,'白飯');assert.equal(ja.rows[0].name,'cooked rice');assert.deepEqual(calls[0][4],{kind:'localized',locale:'ja',displayName:'白飯'});
 delete payload.items[0].name_ja;const missing=await run();assert.equal(missing.rows[0].nutrition.name_ja,null,'fresh missing key explicitly clears old retrieval input');assert.deepEqual(calls[1][4],{kind:'usda-only'});
 locale='en';const en=await run();locale=null;const legacy=await run();
 assert.deepEqual(en,legacy);assert.equal(JSON.stringify(bodies[2]),JSON.stringify(bodies[3]));assert.equal('name_ja' in en.rows[0].nutrition,false);
});

test('actual explicit operator rematch reads stored Japanese key; ordinary recompute does not select again',async()=>{
 const calls=[],writes=[];
 const food={fdcId:7,description:'Rice',dataType:'SR Legacy',foodNutrients:[{nutrientId:1008,nutrientName:'Energy',value:130,unitName:'KCAL'}]};
 const item={id:'i',name:'cooked rice',portion_grams:100,portion_text:'100 g',supersedes:null,gtin:null};
 const prior={post_item_id:'i',name_ja:'白飯',source_ref:'mext:01088',calories:null,protein_g:null,carbs_g:null,fat_g:null,micronutrients:[]};
 const {default:recompute}=load('src/lib/worker/jobs/recompute.ts',{
  '@/lib/mext/meal-match':{createMealReferenceMatcher:()=>async(...args)=>{calls.push(args);return{food,unavailable:null,resolution:null};}},
  '@/lib/pipeline/persist':{markReady:async()=>{},refreshOperatorSavedMeal:async()=>{}},
  '@/lib/fdc/match':{nutritionResolutionBudget:()=>new AbortController().signal,traceNutritionReuse:async()=>{}},
  '@/lib/nutrition/totals':{...real('../src/lib/nutrition/totals.ts'),getCurrentItems:async()=>[]},
  '@/lib/trace/batch':{flushJobTraces:async()=>{}}
 });
 let locale='ja';
 const db={from(table){const q={select(){return q;},eq(){return q;},in(){return q;},abortSignal(){return q;},single:async()=>({data:{caption:'rice',author_locale:locale},error:null}),then(fn){return Promise.resolve({data:table==='current_post_items'?[item]:table==='item_nutrition'?[prior]:[],error:null}).then(fn);}};return q;},rpc:async(name,args)=>{writes.push({name,args});return{data:true,error:null};}};
 const run=operator=>recompute(db,{id:'j',post_id:'p',payload:operator?{operator:'rematch'}:{}});
 await run(false);assert.equal(calls.length,0,'unknown MEXT nutrients retain stored identity');
 await run(true);assert.deepEqual(calls[0][4],{kind:'localized',locale:'ja',displayName:'白飯'});assert.equal(writes.find(row=>row.name==='persist_operator_rematch').args.p_items[0].name_ja,'白飯');
 locale='en';await run(true);locale=null;await run(true);assert.deepEqual(calls[1],calls[2]);assert.deepEqual(calls[1][4],{kind:'usda-only'});
});

test('unchanged correction retains stored MEXT identity and hidden name even when nutrients were not measured',async()=>{
 let matches=0;
 const original={id:'i',name:'cooked rice',name_ja:'白飯',portion_text:'100 g',portion_grams:100,source_ref:'mext:01088',calories:null,protein_g:null,carbs_g:null,fat_g:null,micronutrients:[],resolution:selectedResolution('cooked rice','mext:01088'),box:null,mask_path:null};
 const {replayCorrection}=load('src/lib/worker/jobs/correct.ts',{
  '@/lib/meta/client':{...real('../src/lib/meta/client.ts'),createResponse:async()=>({status:'completed',outputText:JSON.stringify({items:[{name:original.name,portion_text:'100 g',portion_grams:100,region_index:0,keep:'i'}],reply:'Kept.',needs_input:null})})},
  '@/lib/mext/meal-match':{createMealReferenceMatcher:()=>async()=>{matches++;throw Error('must retain');}},
  '@/lib/fdc/match':{nutritionResolutionBudget:()=>new AbortController().signal,traceNutritionReuse:async()=>{}}
 });
 const db={from(table){const q={select(){return q;},eq(){return q;},order(){return q;},limit(n){assert.equal(n,8);return q;},abortSignal(){return q;},single:async()=>({data:{author_locale:'ja',caption:'rice'},error:null}),then(fn){return Promise.resolve({data:table==='post_media'?[]:null,error:null}).then(fn);}};return q;}};
 const result=await replayCorrection(db,'p',[original],[{id:'c',author:'user',body:'Keep rice',created_at:'2026-12-01'}]);
 assert.equal(matches,0);assert.equal(result.rows[0].nutrition.name_ja,'白飯');assert.equal(result.rows[0].nutrition.source_ref,'mext:01088');assert.equal(result.rows[0].nutrition.calories,null);assert.deepEqual(result.rows[0].nutrition.resolution,original.resolution);
});

for(const gtin of ['00016000275683',null])test('hidden-only operator bridge does not replace retained package authority, GTIN='+gtin,async()=>{
 const writes=[],item={id:'new',name:'Packaged rice',gtin,supersedes:'old',portion_grams:100,portion_text:'100 g'};
 const hidden={post_item_id:'new',name_ja:'白飯',source_ref:null,resolution:null,calories:null,protein_g:null,carbs_g:null,fat_g:null,fibre_g:null,sugar_g:null,sodium_mg:null,micronutrients:[]};
 const retained={post_item_id:'old',name_ja:'白飯',source_ref:gtin?'label:fixture':'user:manual',resolution:null,calories:120,protein_g:5,carbs_g:10,fat_g:3,fibre_g:4,sugar_g:2,sodium_mg:30,micronutrients:[],record_description:null,record_data_type:null};
 const {default:recompute}=load('src/lib/worker/jobs/recompute.ts',{
  '@/lib/mext/meal-match':{createMealReferenceMatcher:()=>async()=>{throw Error('Pinned nutrition must not select again');}},
  '@/lib/nutrition/portion':{resolvePortionNutrition:async(_db,_post,id)=>{assert.equal(id,'old');return retained;}},
  '@/lib/pipeline/persist':{markReady:async()=>{},refreshOperatorSavedMeal:async()=>{}},
  '@/lib/fdc/match':{nutritionResolutionBudget:()=>new AbortController().signal,traceNutritionReuse:async()=>{}},
  '@/lib/nutrition/totals':{...real('../src/lib/nutrition/totals.ts'),getCurrentItems:async()=>[]},
  '@/lib/trace/batch':{flushJobTraces:async()=>{}}
 });
 const db={from(table){const q={select(){return q;},eq(){return q;},in(){return q;},abortSignal(){return q;},single:async()=>({data:{caption:'rice',author_locale:'ja'},error:null}),then(fn){return Promise.resolve({data:table==='current_post_items'?[item]:table==='item_nutrition'?[hidden]:[],error:null}).then(fn);}};return q;},rpc:async(name,args)=>{writes.push({name,args});return{data:true,error:null};}};
 await recompute(db,{id:'j',post_id:'p',payload:{operator:'rematch'}});
 const persisted=writes.find(row=>row.name==='persist_operator_rematch').args.p_items;
 assert.deepEqual(persisted,[{...retained,post_item_id:'new',portion_grams:100}]);
});

test('hidden-only rematch key preserves shared-pot historical provenance and is explicitly persisted',async()=>{
 const writes=[],time='2026-12-10T00:00:00Z',item={id:'new',name:'Broth',gtin:null,supersedes:null,portion_grams:100,portion_text:'100 g',created_at:time};
 const hidden={post_item_id:'new',name_ja:'だし汁',source_ref:null,resolution:null,calories:null,protein_g:null,carbs_g:null,fat_g:null,fibre_g:null,sugar_g:null,sodium_mg:null,micronutrients:[]};
 const original={source_ref:'777',name_ja:'だし汁',calories:99,protein_g:5,carbs_g:10,fat_g:3,micronutrients:[]};
 const {default:recompute}=load('src/lib/worker/jobs/recompute.ts',{
  '@/lib/mext/meal-match':{createMealReferenceMatcher:()=>async()=>{throw Error('Shared broth must not select');}},
  '@/lib/nutrition/portion':{resolvePortionNutrition:async()=>null},
  '@/lib/pipeline/persist':{markReady:async()=>{},refreshOperatorSavedMeal:async()=>{}},
  '@/lib/fdc/match':{nutritionResolutionBudget:()=>new AbortController().signal,traceNutritionReuse:async()=>{}},
  '@/lib/nutrition/totals':{...real('../src/lib/nutrition/totals.ts'),getCurrentItems:async()=>[]},
  '@/lib/trace/batch':{flushJobTraces:async()=>{}}
 });
 const db={from(table){const q={select(){return q;},eq(){return q;},in(){return q;},abortSignal(){return q;},single:async()=>({data:{caption:'Shared shabu hot pot',author_locale:'ja'},error:null}),then(fn){return Promise.resolve({data:table==='current_post_items'?[item]:table==='item_nutrition'?[hidden]:table==='post_items'?[{name:'Broth',portion_text:'100 g',portion_grams:100,item_nutrition:original}]:[],error:null}).then(fn);}};return q;},rpc:async(name,args)=>{writes.push({name,args});return{data:true,error:null};}};
 await recompute(db,{id:'j',post_id:'p',payload:{operator:'rematch'}});
 const row=writes.find(row=>row.name==='persist_operator_rematch').args.p_items[0];
 const {sharedPotMarker}=real('../src/lib/nutrition/hot-pot.ts');
 assert.equal(row.calories,0);assert.equal(row.name_ja,'だし汁');assert.deepEqual(sharedPotMarker(row.source_ref).original,original);
});
