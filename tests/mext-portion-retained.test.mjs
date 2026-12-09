import test from'node:test';import assert from'node:assert/strict';import{readFileSync}from'node:fs';import{importRows}from'../scripts/lib/mext-import.mjs';import{resolvePortionNutrition}from'../src/lib/nutrition/portion.ts';import{selectedResolution}from'../src/lib/nutrition/resolution.ts';
const raw=importRows(JSON.parse(readFileSync(new URL('./fixtures/mext-source-sample.json',import.meta.url),'utf8')),{}).find(r=>r.food_number==='01088');
function db(name,record=raw,receipt=selectedResolution(name,'mext:01088')){const nutrition={post_item_id:'old',calories:156,protein_g:2.5,carbs_g:37.1,fat_g:0.3,micronutrients:[],source_ref:'mext:01088',resolution:receipt};return{from:table=>({select:()=>({eq(){return this;},abortSignal(){return this;},maybeSingle:async()=>({data:table==='post_items'?{id:'old',name,portion_grams:100,portion_text:'100 g',supersedes:null}:table==='item_nutrition'?nutrition:table==='jp_foods'?record:null,error:null})})})};}
test('actual portion edit retains trusted Japanese item identity without rerunning English-name search',async()=>{const n=await resolvePortionNutrition(db('白飯'),'post','old','白飯',150,'150 g');assert.equal(n.calories,234);assert.equal(n.source_ref,'mext:01088');assert.equal(n.resolution.name,'白飯');});
test('actual portion edit retains caption-authorized joined reference rather than rejecting absent caption',async()=>{const record={...raw,name_en:'Rice, cooked, without butter'};const n=await resolvePortionNutrition(db('cooked rice',record),'post','old','cooked rice',150,'150 g');assert.equal(n.calories,234);assert.equal(n.source_ref,'mext:01088');});

test('stored reference requires trusted receipt and still rejects held or changed identity',async()=>{
 await assert.rejects(resolvePortionNutrition(db('cooked rice',raw,null),'post','old','cooked rice',150,'150 g'),/not trusted/);
 await assert.rejects(resolvePortionNutrition(db('cooked rice',{...raw,identity_status:'no_english',name_en:null}),'post','old','cooked rice',150,'150 g'),/not trusted/);
 await assert.rejects(resolvePortionNutrition(db('cooked rice',{...raw,food_number:'01089'}),'post','old','cooked rice',150,'150 g'),/not trusted/);
 await assert.rejects(resolvePortionNutrition(db('cooked rice',raw,selectedResolution('different item','mext:01088')),'post','old','cooked rice',150,'150 g'),/not trusted/);
});
