import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {sharedNutrition} from '../src/lib/nutrition/hot-pot.ts';
import {renderNutritionTable} from './fixtures/render-nutrition-table.mjs';

for(const locale of ['en','ja']){
 const messages=JSON.parse(fs.readFileSync(new URL('../messages/'+locale+'.json',import.meta.url)));
 for(const kind of ['broth','sauce'])test(locale+' real NutritionTable renders excluded '+kind+' as policy zero without an external citation',()=>{
  for(const source_ref of ['173227','mext:01088',null]){
   const item={id:'shared',name:kind==='broth'?'Broth':'Dipping sauce',portion_grams:100,...sharedNutrition(kind,{source_ref,calories:30,micronutrients:[]})};
   const html=renderNutritionTable(locale,messages,[item]);
   assert.match(html,/<table/);
   assert.equal(html.match(/<div[^>]*data-meal-sources[^>]*>([\s\S]*?)<\/div>/)?.[1],'','policy zero has no source line');
   for(const key of ['sourceUsda','sourceMext','sourceEstimate'])assert.ok(!html.includes(messages.card[key]),key+' must not describe policy zero');
  }
 });
 test(locale+' real NutritionTable still refuses malformed shared-pot markers',()=>{
  for(const source_ref of ['shared-pot:v1:broken','shared-pot:v1:{"kind":"bread","original":null}','shared-pot:v1:{"kind":"broth"}','shared-pot:v1:{"kind":"broth","original":[]}','invented:unknown']){
   assert.throws(()=>renderNutritionTable(locale,messages,[{id:'bad',name:'Broth',micronutrients:[],source_ref}]),/Unknown nutrition source/);
  }
 });
}
