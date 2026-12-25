import test from 'node:test';
import assert from 'node:assert/strict';
import {drinksFromItems} from '../src/lib/intake/drinks-from-items.ts';
import {getPostHydrationData} from '../src/lib/intake/hydration.ts';
import {cardDataFromRow} from '../src/lib/pipeline/card-data.ts';
import {summaryLine} from '../src/lib/posts/summary-line.ts';
import {nutritionTranslator} from '../src/i18n/nutrition.ts';
import {cardTranslators} from './fixtures/card-translators.mjs';
import {sumRecordedAlcohol,itemAlcoholUnknown,alcoholGrams} from '../src/lib/intake/alcohol.ts';
import {createTranslator} from 'next-intl';
import {intakeDaySummary} from '../src/lib/intake/day-summary.ts';
import fs from 'node:fs';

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
for(const alcohol of [null,0,14])test('rum and coke day/card preserve caffeine and exclude fluid; alcohol='+alcohol,async()=>{
 const {item,db}=fixture(alcohol);
 const hydration=(await getPostHydrationData(db,'owner',[{id:'post',eaten_at,items:[item]}],'UTC')).post;
 assert.equal(hydration.dayHydration.caffeineMg,20);assert.equal(hydration.dayHydration.drinksMl,0);assert.equal(hydration.dayHydration.totalMl,0);
 assert.equal(hydration.itemDrinks[0].kind,'alcohol');assert.equal(hydration.itemDrinks[0].alcoholG,alcohol);assert.equal(hydration.drink.alcoholG,alcohol);assert.equal(hydration.drink.caffeineMg,20);assert.equal(hydration.drink.ml,0);
 for(const locale of ['en','ja']){
  const card=cardDataFromRow({id:'post',eaten_at,items:[item],...hydration},locale,cardTranslators(locale));
  assert.equal(card.wording.alcoholG,alcohol);
  if(alcohol===null){assert.equal(card.drinkDetail,locale==='en'?'alcohol unavailable':'アルコール量は不明');assert.match(summaryLine({id:'post',eaten_at,items:[item],...hydration},nutritionTranslator(locale),locale),locale==='en'?/alcohol unavailable/:/アルコール量は不明/);}
  else {assert.equal(card.drinkDetail,locale==='en'?`${alcohol} g alcohol · ${(alcohol/14).toFixed(1)} standard drinks`:`アルコール ${alcohol} g · 標準ドリンク ${(alcohol/14).toFixed(1)}杯`);assert.equal(summaryLine({id:'post',eaten_at,items:[item],...hydration},nutritionTranslator(locale),locale),locale==='en'?`Drank: ${alcohol} g alcohol · ${(alcohol/14).toFixed(1)} standard drinks · 120 kcal`:`飲んだ量：アルコール ${alcohol} g · 標準ドリンク ${(alcohol/14).toFixed(1)}杯 · 120 kcal`);}
 }
});

test('overlay alcohol state and existing EN/JA copy distinguish positive, zero and missing or invalid values',()=>{
 for(const locale of ['en','ja']){
  const t=createTranslator({locale,messages:JSON.parse(fs.readFileSync(new URL('../messages/'+locale+'.json',import.meta.url))).post});
  for(const value of [14,0,null,NaN]){
   const {item}=fixture(value),known=value!==null&&Number.isFinite(value);
   assert.equal(itemAlcoholUnknown(item),!known);
   const label=known?t('itemAlcohol',{name:item.name,amount:String(Math.round(alcoholGrams(item.micronutrients)))}):t('itemAlcoholUnavailable',{name:item.name});
   assert.equal(label,locale==='en'?(known?`Rum and coke · ${value} g alcohol`:'Rum and coke · alcohol unavailable'):(known?`Rum and coke · アルコール ${value} g`:'Rum and coke · アルコール量は不明'));
  }
 }
});
test('nonfinite alcohol presentation remains unavailable in card and summary',async()=>{
 const {item,db}=fixture(0),hydration=(await getPostHydrationData(db,'owner',[{id:'post',eaten_at,items:[item]}],'UTC')).post;
 hydration.drink.alcoholG=NaN;
 for(const locale of ['en','ja']){
  assert.equal(cardDataFromRow({items:[item],...hydration},locale,cardTranslators(locale)).drinkDetail,locale==='en'?'alcohol unavailable':'アルコール量は不明');
  assert.match(summaryLine({items:[item],...hydration},nutritionTranslator(locale),locale),locale==='en'?/alcohol unavailable/:/アルコール量は不明/);
 }
});

test('actual day-summary formatter keeps known zero and unavailable alcohol separate in EN/JA',()=>{
 for(const locale of ['en','ja']){
  const t=createTranslator({locale,messages:JSON.parse(fs.readFileSync(new URL('../messages/'+locale+'.json',import.meta.url))).postMenu});
  for(const value of [14,0,null,NaN]){
   const known=value!==null&&Number.isFinite(value),day=intakeDaySummary([{kind:'alcohol',amount:value,alcoholG:value,ml:150,caffeineMg:0}]);
   const line=t('drinkTodaySummary',{ml:String(day.ml),mlState:day.mlState,caffeine:String(day.caffeine),caffeineState:day.caffeineUnknown?'unknown':'known',alcohol:String(day.alcohol),alcoholState:day.alcoholKnown?'present':'other',unavailableState:day.alcoholUnavailable?'yes':'other'});
   assert.equal(line,locale==='en'?'Today: 150 ml from drinks · 0 mg caffeine'+(known?` · ${value} g alcohol`:' · alcohol unavailable'):'今日：飲み物から 150 ml · カフェイン 0 mg'+(known?` · アルコール ${value} g`:' · アルコール量は不明'));
  }
 }
});
test('actual measured-zero producer retains caffeine/fluid without an invented unknown-alcohol row',async()=>{
 const {item,db}=fixture(0),produced=drinksFromItems([item]);
 assert.equal(produced[0].kind,'caffeine');assert.equal(produced[0].amount,20);assert.equal(produced[0].alcoholG,0);
 const base=db.from.bind(db);db.from=table=>table==='intake_logs'?new Proxy({},{get(_,key){if(key==='then')return resolve=>resolve({data:produced.map(row=>({...row,post_id:'post',source:'item',logged_at:eaten_at})),error:null});return()=>db.from(table);}}):base(table);
 const hydration=(await getPostHydrationData(db,'owner',[{id:'post',eaten_at,items:[item]}],'UTC')).post;
 assert.equal(hydration.drink.kind,'caffeine');assert.equal(hydration.dayHydration.drinksMl,330);
 const day=intakeDaySummary(produced);assert.equal(day.alcoholUnavailable,false);assert.equal(day.caffeine,20);assert.equal(day.ml,330);
 for(const locale of ['en','ja']){
  assert.equal(cardDataFromRow({items:[item],...hydration},locale,cardTranslators(locale)).drinkDetail,locale==='en'?'0 g alcohol · 0.0 standard drinks':'アルコール 0 g · 標準ドリンク 0.0杯');
  const summary=summaryLine({items:[item],...hydration},nutritionTranslator(locale),locale);assert.match(summary,/330/);assert.match(summary,/20/);assert.doesNotMatch(summary,/alcohol unavailable|アルコール量は不明/);
 }
});
