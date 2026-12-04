import test from 'node:test';
import assert from 'node:assert/strict';
import {drinksFromItems} from '../src/lib/intake/drinks-from-items.ts';
import {getPostHydrationData} from '../src/lib/intake/hydration.ts';
import {cardDataFromRow} from '../src/lib/pipeline/card-data.ts';
import {summaryLine} from '../src/lib/posts/summary-line.ts';
import {nutritionTranslator} from '../src/i18n/nutrition.ts';
import {cardTranslators} from './fixtures/card-translators.mjs';
import {sumRecordedAlcohol} from '../src/lib/intake/alcohol.ts';

const eaten_at='2026-12-01T12:00:00Z';
function fixture(alcohol){
 const micronutrients=[{nutrientId:1057,value:20,unitName:'MG',basis:'portion'},{nutrientId:1051,value:300,unitName:'G',basis:'portion'},...(alcohol===null?[]:[{nutrientId:1018,value:alcohol,unitName:'G',basis:'portion'}])];
 const nutrition={post_item_id:'rum',calories:120,protein_g:0,carbs_g:5,fat_g:0,fibre_g:0,sugar_g:5,sodium_mg:0,source_ref:'7',food_category:'Liquor and cocktails',micronutrients};
 const item={id:'rum',post_id:'post',name:'Rum and coke',portion_text:'330 ml',portion_grams:330,...nutrition};
 const tables={posts:[{id:'post',eaten_at}],current_post_items:[{...item,item_nutrition:nutrition}],item_nutrition:[nutrition],intake_logs:[{post_id:'post',post_item_id:'rum',kind:'alcohol',amount:alcohol,source:'item',ml:330,label:item.name,logged_at:eaten_at}]};
 const db={from(table){let start=0,end=999,ids,column;let chain;chain=new Proxy({},{get(_,key){
  if(key==='then')return resolve=>resolve({data:tables[table].filter(row=>!ids||ids.includes(row[column])).slice(start,end+1),error:null});
  if(key==='in')return(k,value)=>{column=k;ids=value;return chain;};
  if(key==='range')return(a,b)=>{start=a;end=b;return chain;};
  return()=>chain;
 }});return chain;}};
 return{item,db};
}

test('unknown alcohol remains an alcohol row with measured caffeine, never an invented amount',()=>{
 const {item}=fixture(null),rows=drinksFromItems([item]);
 assert.equal(rows.length,1);assert.equal(rows[0].kind,'alcohol');assert.equal(rows[0].amount,null);assert.equal(rows[0].alcoholG,null);assert.equal(rows[0].caffeineMg,20);
});
test('mixed measured and unknown alcohol keeps the aggregate unknown, with measured zero preserved',()=>{
 assert.equal(sumRecordedAlcohol([14,null]),null);assert.equal(sumRecordedAlcohol([0]),0);assert.equal(sumRecordedAlcohol([14,6]),20);
});
for(const alcohol of [null,14])test('rum and coke day/card preserve caffeine and exclude fluid; alcohol='+alcohol,async()=>{
 const {item,db}=fixture(alcohol);
 const hydration=(await getPostHydrationData(db,'owner',[{id:'post',eaten_at,items:[item]}],'UTC')).post;
 assert.equal(hydration.dayHydration.caffeineMg,20);assert.equal(hydration.dayHydration.drinksMl,0);assert.equal(hydration.dayHydration.totalMl,0);
 assert.equal(hydration.itemDrinks[0].kind,'alcohol');assert.equal(hydration.itemDrinks[0].alcoholG,alcohol);assert.equal(hydration.drink.alcoholG,alcohol);assert.equal(hydration.drink.caffeineMg,20);assert.equal(hydration.drink.ml,0);
 for(const locale of ['en','ja']){
  const card=cardDataFromRow({id:'post',eaten_at,items:[item],...hydration},locale,cardTranslators(locale));
  assert.equal(card.wording.alcoholG,alcohol);
  if(alcohol===null){assert.equal(card.drinkDetail,locale==='en'?'alcohol unavailable':'アルコール量は不明');assert.match(summaryLine({id:'post',eaten_at,items:[item],...hydration},nutritionTranslator(locale),locale),locale==='en'?/alcohol unavailable/:/アルコール量は不明/);}
  else assert.match(card.drinkDetail,/14/);
 }
});
