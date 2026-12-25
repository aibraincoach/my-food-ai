import {fixtureCache} from './fixtures/fdc-cache-envelope.mjs';
import test from 'node:test';
import {notInTables} from './fixtures/local-foods.mjs';
import assert from 'node:assert/strict';
import {resolvePortionNutrition} from '../src/lib/nutrition/portion.ts';
import {getFoodById} from '../src/lib/fdc/client.ts';
const detail={fdcId:77,description:'Selected rice',dataType:'Foundation',foodNutrients:[{nutrient:{id:1008,name:'Energy',unitName:'KCAL'},amount:200}]};
const nutrition={post_item_id:'original',source_ref:'77',calories:100,protein_g:null,carbs_g:null,fat_g:null,fibre_g:null,sugar_g:null,sodium_mg:null,micronutrients:[{nutrientId:1008,nutrientName:'Energy',unitName:'KCAL',value:100,basis:'portion'}]};
function admin({unknown=false,renamed=false,cache=true}={}){
 const items={second:{id:'second',name:'Selected rice',portion_grams:75,supersedes:'first'},first:{id:'first',name:'Selected rice',portion_grams:100,supersedes:'original'},original:{id:'original',name:renamed?'Other food':'Selected rice',portion_grams:unknown?null:50,supersedes:null}};
 return {from(table){let key;const q={select(){return q;},eq(column,value){if(column!=='post_id')key=value;return q;},maybeSingle(){const row=unknown?{...nutrition,calories:null,micronutrients:[]}:nutrition;return Promise.resolve({data:table==='post_items'?items[key]??null:table==='item_nutrition'?(key==='original'?row:null):cache?{fetched_at:new Date().toISOString(),response:fixtureCache({kind:'fdc-detail-v1',fdcId:77,payload:detail})}:null,error:null,status:200});},upsert(value){assert.equal(table,'fdc_cache');assert.equal(value.query,'fdc-detail-v2:77');return Promise.resolve({error:null,status:201});}};return q;}};
}
test('rapid pending revisions retain exact identity and original density',async()=>{
 const n=await resolvePortionNutrition(admin(),'post','second','Selected rice',25);
 assert.equal(n.source_ref,'77');assert.equal(n.calories,50);
 assert.equal(await resolvePortionNutrition(admin({renamed:true}),'post','second','Selected rice',25),null);
});
test('unknown portion becomes known using exact retained food reference',async()=>{
 const n=await resolvePortionNutrition(admin({unknown:true}),'post','second','Selected rice',75);
 assert.equal(n.source_ref,'77');assert.equal(n.calories,150);
});
test('exact identity endpoint validates response and never searches by name',async()=>{
 const original=globalThis.fetch;const key=process.env.FDC_API_KEY;process.env.FDC_API_KEY='fixture';
 try{globalThis.fetch=async url=>{assert.equal(new URL(url).pathname,'/fdc/v1/food/77');return Response.json(detail);};
 assert.equal((await getFoodById(notInTables(admin({cache:false})),77)).foodNutrients[0].value,200);
 globalThis.fetch=async()=>Response.json({...detail,fdcId:78});
 await assert.rejects(getFoodById(notInTables(admin({cache:false})),77),/invalid food detail/);
 }finally{globalThis.fetch=original;if(key===undefined)delete process.env.FDC_API_KEY;else process.env.FDC_API_KEY=key;}
});

for(const source_ref of ['barcode:123','barcode-own:123'])test(source_ref+' preserves values and provenance on a volume edit without a lookup',async()=>{
 const row={post_item_id:'original',calories:100,protein_g:1,carbs_g:10,fat_g:2,fibre_g:null,sugar_g:null,sodium_mg:null,source_ref,micronutrients:[]};
 const admin={from(table){assert.ok(['post_items','item_nutrition'].includes(table));const q={select(){return q;},eq(){return q;},async maybeSingle(){return {data:table==='post_items'?{name:'Drink',portion_grams:null,portion_text:'100 ml',supersedes:null}:row,error:null};}};return q;}};
 const result=await resolvePortionNutrition(admin,'post','original','Drink',null,'200 ml');assert.equal(result.calories,200);assert.equal(result.source_ref,source_ref);
});

test('derived-volume portion replay scales retained facts without a mass guess',async()=>{
 const {rescalePortionNutrition}=await import('../src/lib/nutrition/portion.ts');
 const prior={post_item_id:'cola',calories:140,protein_g:0,carbs_g:35,fat_g:0,fibre_g:0,sugar_g:35,sodium_mg:12,micronutrients:[{nutrientId:1057,value:31,basis:'portion'}],source_ref:'174852',record_description:'Retained cola',record_data_type:'SR Legacy'};
 const next=rescalePortionNutrition(prior,342,null,'342 g (330 ml)','660 ml');
 assert.equal(next.calories,280);assert.equal(next.carbs_g,70);assert.equal(next.micronutrients[0].value,62);assert.equal(next.source_ref,prior.source_ref);assert.equal(next.record_description,prior.record_description);
 assert.equal(rescalePortionNutrition(prior,342,null,'342 g','660 ml').calories,null,'grams alone never establish volume');
});

test('ambiguous package text never authorizes retained volume ratio',async()=>{
 const {rescalePortionNutrition}=await import('../src/lib/nutrition/portion.ts');
 const prior={post_item_id:'cola',calories:280,protein_g:0,carbs_g:70,fat_g:0,fibre_g:0,sugar_g:70,sodium_mg:24,micronutrients:[],source_ref:'174852'};
 for(const text of ['2 x 330 ml cans','330 ml +330 ml','1 can (330 ml) and330 ml'])assert.equal(rescalePortionNutrition(prior,684,null,text,'660 ml').calories,null,text+' cannot supply total volume');
});
