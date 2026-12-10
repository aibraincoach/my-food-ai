import test from 'node:test';import assert from 'node:assert/strict';
import {reportMail} from '../src/lib/reports/mail.ts';
import {getCurrentItems,sumNutrition} from '../src/lib/nutrition/totals.ts';
import {cardDataFromRow} from '../src/lib/pipeline/card-data.ts';
import {cardTranslators} from './fixtures/card-translators.mjs';
const id='10000000-0000-4000-8000-000000000001';
test('new internal source identities and person scopes never enter the email DTO',()=>{
 const privateKey='PRIVATE_RECORD_SCOPE';const m=reportMail(id,id,[{kind:'numbers',reason:'high',snapshot:{nutrition_basis:'consumed_portion',items:[{id,name:'Rice',calories:100,protein_g:8,carbs_g:15,fat_g:2,food_record:{state:'resolved',kind:'barcode_own',key:privateKey},source_ref:privateKey,not_eaten_calories:40}]}}],'https://example.invalid');
 assert.doesNotMatch(JSON.stringify(m),/PRIVATE_RECORD_SCOPE|barcode_own|food_record|source_ref/);assert.match(m.text,/kcal 100, protein 8g/);assert.doesNotMatch(m.text,/kcal 60/);
});
test('actual current-item reader and EN/JA card retain consumed nutrients with separate leftovers; unknown stays unknown',async()=>{
 const item={id,name:'Rice',source:'model',portion_grams:100,portion_text:'100 g',not_eaten_grams:40,not_eaten_calories:40,not_eaten_count_text:'40 g'};
 const nutrition={post_item_id:id,calories:100,protein_g:8,carbs_g:15,fat_g:2,fibre_g:null,sugar_g:null,sodium_mg:null,micronutrients:[],source_ref:'12345'};
 const db={from(table){const q={select(){return q;},eq(){return q;},order(){return q;},in(){return q;},then(resolve){return Promise.resolve({data:table==='current_post_items'?[item]:[nutrition],error:null}).then(resolve);}};return q;}};
 const items=await getCurrentItems(db,'meal');assert.equal(items[0].calories,100);assert.equal(items[0].not_eaten_calories,40);assert.equal(sumNutrition(items).calories,100);
 for(const locale of ['en','ja']){const card=cardDataFromRow({items},locale,cardTranslators(locale));assert.equal(card.kcal,100);assert.equal(card.macros.protein,8);}
 nutrition.calories=null;const unknown=await getCurrentItems(db,'meal');assert.equal(sumNutrition(unknown).calories,null);
 for(const locale of ['en','ja'])assert.equal(cardDataFromRow({items:unknown},locale,cardTranslators(locale)).kcal,null);
});
