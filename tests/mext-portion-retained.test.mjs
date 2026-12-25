// A stored Japanese record behaves like any other: an edit rescales the saved numbers, and the record is read only when there are none.
import test from 'node:test';import assert from 'node:assert/strict';
import {japanRows,tableRow} from './fixtures/japan-food.mjs';import {answer} from './fixtures/local-foods.mjs';
import {resolvePortionNutrition} from '../src/lib/nutrition/portion.ts';import {selectedResolution} from '../src/lib/nutrition/resolution.ts';
const rice=tableRow(japanRows.find(row=>row.food_number==='01088')),macros={calories:156,protein_g:2.5,carbs_g:37.1,fat_g:0.3};
function db(name,{record=rice,grams=100,stored={}}={}){
 const asked=[],nutrition={post_item_id:'old',...macros,micronutrients:[],source_ref:'mext:01088',resolution:selectedResolution(name,'mext:01088'),name_ja:'白飯',...stored};
 return{asked,from:table=>{const filters=[],q={select:()=>q,eq:(...f)=>{filters.push(f);return q;},in:(...f)=>{filters.push(f);return q;},abortSignal:()=>q,
  limit:()=>{assert.equal(table,'all_reference_foods');asked.push(filters);return answer(record?[record]:[]);},
  maybeSingle:async()=>({data:table==='post_items'?{id:'old',name,portion_grams:grams,portion_text:'100 g',supersedes:null}:nutrition,error:null})};return q;}};
}
test('a portion edit keeps the Japanese record and scales the saved numbers without reading the table again',async()=>{
 const admin=db('白飯'),n=await resolvePortionNutrition(admin,'post','old','白飯',150,'150 g');
 assert.equal(n.calories,234);assert.equal(n.source_ref,'mext:01088');assert.equal(n.resolution.name,'白飯');assert.equal(n.name_ja,'白飯');assert.deepEqual(admin.asked,[]);
});
test('an item saved without an amount gets its numbers from exactly the record it names',async()=>{
 const admin=db('cooked rice',{grams:null,stored:{calories:null,protein_g:null,carbs_g:null,fat_g:null}}),n=await resolvePortionNutrition(admin,'post','old','cooked rice',150,'150 g');
 assert.equal(n.calories,234);assert.equal(n.source_ref,'mext:01088');assert.deepEqual(admin.asked,[[['food_table',['japan']],['record','01088']]]);
});
test('a record that has left the table is an error where it is needed, and never becomes another food',async()=>{
 const empty={calories:null,protein_g:null,carbs_g:null,fat_g:null};
 await assert.rejects(resolvePortionNutrition(db('cooked rice',{record:null,grams:null,stored:empty}),'post','old','cooked rice',150,'150 g'),/reference is missing/);
 assert.equal((await resolvePortionNutrition(db('cooked rice',{record:null}),'post','old','cooked rice',150,'150 g')).calories,234,'an ordinary edit needs no record');
 assert.equal(await resolvePortionNutrition(db('cooked rice'),'post','old','fried rice',150,'150 g'),null,'a renamed item is matched again');
});
