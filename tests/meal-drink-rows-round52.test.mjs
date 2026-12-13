// Round 52 (#455 board): a meal that holds drinks gains drink rows on its card,
// replacing the old "Drinks with this meal: ..." text line.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {cardTranslators} from './fixtures/card-translators.mjs';
import {cardDataFromRow} from '../src/lib/pipeline/card-data.ts';
import {drinkGlyph} from '../src/lib/intake/drink-glyph.ts';

const meal={items:[{name:'Burger',portion_grams:230,calories:600,protein_g:30,carbs_g:50,fat_g:25}],kind:'meal'};
const beer={label:'Beer',ml:500,caffeineMg:0,kind:'alcohol',alcoholG:20};
const water={label:'Water',ml:500,caffeineMg:0};
const coffee={label:'Coffee',ml:240,caffeineMg:95};
const wine={label:'Red wine',ml:150,caffeineMg:0,kind:'alcohol',alcoholG:null};
const card=(itemDrinks,locale='en')=>cardDataFromRow({...meal,itemDrinks},locale,cardTranslators(locale));

test('each row: ml, then caffeine for coffee, alcohol and standard drinks for alcohol, ml only for water',()=>{
 assert.deepEqual(card([coffee,beer]).mealDrinks.map(row=>[row.glyph,row.name,row.detail]),
  [['coffee','Coffee','240 ml · 95 mg caffeine'],['beer','Beer','500 ml · 20 g alcohol · 1.4 standard drinks']]);
 assert.equal(card([water]).mealDrinks[0].detail,'500 ml');
 assert.equal(card([wine]).mealDrinks[0].detail,'150 ml · alcohol unavailable');
});

test('two rows fit; the rest become one "+ N more drinks" line',()=>{
 assert.equal(card([coffee,beer]).moreDrinks,undefined);
 const three=card([beer,water,coffee]);
 assert.equal(three.mealDrinks.length,2);assert.equal(three.moreDrinks,'+ 1 more drink');
 assert.equal(card([beer,water,coffee,wine]).moreDrinks,'+ 2 more drinks');
});

test('Japanese reads as drawn on the #455 board',()=>{
 const ja=card([beer,water,coffee],'ja');
 assert.deepEqual(ja.mealDrinks.map(row=>row.detail),['500 ml · アルコール 20 g · 標準ドリンク 1.4杯','500 ml']);
 assert.equal(ja.moreDrinks,'他1件の飲み物');
 assert.equal(card([coffee],'ja').mealDrinks[0].detail,'240 ml · カフェイン 95 mg');
});

test('a liquid-only card is unchanged and the old meal-drink sentence is gone',()=>{
 assert.equal(card([]).mealDrinks?.length??0,0);
 const en=JSON.parse(fs.readFileSync('messages/en.json','utf8')).card;
 assert.equal(en.mealDrinks,undefined);assert.equal(en.caffeineSuffix,undefined);
 assert.equal(fs.readFileSync('src/components/ResultsCard.tsx','utf8').includes('mealDrinkLine'),false);
});

test('Japanese drink names get their own picture, as on the JA board',()=>{
 assert.equal(drinkGlyph('ビール','alcohol'),'beer');assert.equal(drinkGlyph('赤ワイン','alcohol'),'wine');
 assert.equal(drinkGlyph('ウイスキーハイボール','alcohol'),'cocktail');
 assert.equal(drinkGlyph('コーヒー','caffeine'),'coffee');assert.equal(drinkGlyph('緑茶','caffeine'),'coffee');
 assert.equal(drinkGlyph('水','water'),'water');assert.equal(drinkGlyph('お水 (500ml)','water'),'water');
 assert.equal(drinkGlyph('水ようかん','water'),'tumbler');
 // English unchanged.
 assert.equal(drinkGlyph('Water','water'),'water');assert.equal(drinkGlyph('Bintang','alcohol'),'beer');assert.equal(drinkGlyph('Cola','caffeine'),'tumbler');
});
