import test from 'node:test';import assert from 'node:assert/strict';
import {drinksFromItems} from '../src/lib/intake/drinks-from-items.ts';
import {sumIntake,groupIntakeByDay} from '../src/lib/intake/intake.ts';
import {scaleNutrition} from '../src/lib/fdc/nutrients.ts';
const food={fdcId:1,description:'Coffee',foodCategory:'coffee',foodNutrients:[{nutrientId:1008,nutrientName:'Energy',unitName:'KCAL',value:1}]};
test('unknown caffeine preserves a 240 ml drink for USDA, label and rejected estimate data',()=>{
 for(const n of [scaleNutrition(food,240),scaleNutrition({...food,fdcId:0,dataType:'Label'},240),scaleNutrition(null,240,{code:'no_caffeine',detail:'',foodCategory:'coffee'})]){
  const row=drinksFromItems([{id:'item',name:'Kopi talua',portion_grams:240,portion_text:'240 ml',food_category:n.foodCategory,micronutrients:n.micronutrients}]);
  assert.equal(row.length,1);assert.equal(row[0].ml,240);assert.equal(row[0].kind,'caffeine');assert.equal(row[0].amount,null);assert.equal(row[0].caffeineUnknown,true);
 }
});
test('an unknown caffeine row keeps its day present and does not become a known zero',()=>{
 const rows=[{kind:'caffeine',amount:null,logged_at:'2026-01-01T12:00:00Z'}];
 assert.deepEqual(sumIntake(rows),{water:0,caffeine:0,caffeineUnknown:true});
 assert.deepEqual(groupIntakeByDay(rows,s=>s.slice(0,10)).get('2026-01-01'),{water:0,caffeine:0,caffeineUnknown:true});
});

test('unknown caffeine is shown on cards, post summaries, saved snapshots and nutrition tables in both locales',async()=>{
 const {cardTranslators}=await import('./fixtures/card-translators.mjs');const {nutritionTranslator}=await import('../src/i18n/nutrition.ts');const {nutrientsTranslator}=await import('../src/i18n/nutrients.ts');
 const {cardDataFromRow}=await import('../src/lib/pipeline/card-data.ts');const {summaryLine}=await import('../src/lib/posts/summary-line.ts');const {savedItemsLine}=await import('../src/lib/posts/saved-summary.ts');const {nutritionTableRows}=await import('../src/lib/nutrition/table.ts');const {ResultsCard}=await import('../src/components/ResultsCard.tsx');const {renderToStaticMarkup}=await import('react-dom/server');const React=await import('react');
 for(const locale of ['en','ja']){
  const word=locale==='en'?'caffeine unavailable':'カフェイン量は不明',tn=nutritionTranslator(locale),translators=cardTranslators(locale);
  for(const path of ['estimate','USDA','label']){
   const item={id:'item',name:'Coffee',portion_text:'240 ml',portion_grams:240,food_category:'coffee',source_ref:path==='estimate'?'unavailable:no_caffeine:':'1',micronutrients:[],calories:2,protein_g:0,carbs_g:0,fat_g:0};
   const [row]=drinksFromItems([item]);const drink={source:'item',kind:'caffeine',label:'Coffee',ml:240,caffeineMg:0,caffeineUnknown:true,dayCaffeineUnknown:true,drinksMl:240,foodMl:0,totalMl:240};const post={items:[item],kind:'drink',itemDrinks:[row],drink};
   const card=cardDataFromRow(post,locale,translators);assert.ok(card.drinkLine.includes(word),path);assert.equal(card.drinkDetail,word);assert.equal(card.amountMl,240);assert.equal(card.hydration.caffeineUnknown,true);
   const html=renderToStaticMarkup(React.createElement(ResultsCard,{data:card,locale,...translators}));assert.ok(html.includes(word),path);assert.doesNotMatch(html,/0 mg/);
   const summary=summaryLine(post,tn,locale);assert.ok(summary.includes(word),path);assert.ok(summary.includes('240'),path);
   const saved=savedItemsLine([{...item,nutrition:item}],tn,locale,[{...row,source:'item',item_name:'Coffee'}]);assert.ok(saved.includes(word),path);assert.ok(saved.includes('240'),path);
   const caffeine=nutritionTableRows([item],tn,nutrientsTranslator(locale),locale).find(r=>r.name===nutrientsTranslator(locale)('nutrient_1057'));assert.equal(caffeine.value,null,path);
  }
 }
});

test('the intake sheet and day story say unavailable in English and Japanese without a zero caffeine total',async()=>{
 const {createTranslator}=await import('next-intl');const {intakeLine}=await import('../src/lib/intake/intake.ts');
 for(const locale of ['en','ja']){
  const fs=await import('node:fs');const messages=JSON.parse(fs.readFileSync(new URL('../messages/'+locale+'.json',import.meta.url),'utf8'));const t=createTranslator({locale,messages,namespace:'postMenu'}),tn=createTranslator({locale,messages,namespace:'nutrition'}),word=locale==='en'?'caffeine unavailable':'カフェイン量は不明';
  const line=t('drinkTodaySummary',{ml:'240',mlState:'known',caffeine:'0',caffeineState:'unknown',alcohol:'0',alcoholState:'other',unavailableState:'other'});assert.ok(line.includes(word));assert.ok(line.includes('240'));assert.doesNotMatch(line,/0 mg/);
  assert.equal(intakeLine({water:0,caffeine:0,caffeineUnknown:true},{caffeineUnavailable:tn('caffeineUnavailable')}),word);
 }
});
