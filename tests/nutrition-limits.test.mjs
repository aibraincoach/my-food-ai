// #1822: a record or estimate with an impossible number is passed over for the next one, and never cut down to a limit.
import test from 'node:test';import assert from 'node:assert/strict';
import {brokenLimits,drinkSize} from '../src/lib/nutrition/limits.ts';
import {matchFood} from '../src/lib/fdc/match.ts';
import {drinksFromItems} from '../src/lib/intake/drinks-from-items.ts';
const IDS={kcal:1008,p:1003,f:1004,c:1005,fibre:1079,sugar:2000,sodium:1093,caffeine:1057,alcohol:1018};
const food=(values,description='Fixture')=>({fdcId:1,description,dataType:'SR Legacy',foodNutrients:Object.entries(values).map(([key,value])=>({nutrientId:IDS[key],nutrientName:key,unitName:key==='kcal'?'KCAL':['sodium','caffeine'].includes(key)?'MG':'G',value}))});
test('numbers no food can have',()=>{
 for(const [name,values,rule] of [['oil',{kcal:1200},'energy-density'],['bar',{kcal:460,p:30,f:0,c:80},'macros-over-weight'],['salad',{kcal:300,p:2,f:1,c:5},'energy-over-macros'],['salt',{kcal:0,sodium:60000},'sodium'],['jam',{kcal:250,p:0,f:0,c:20,sugar:60},'sugar-over-carbs'],['bran',{kcal:200,p:10,f:3,c:10,fibre:40},'fibre-over-carbs'],['cola',{kcal:42,caffeine:300},'caffeine'],['green tea',{kcal:1,caffeine:900},'caffeine']])assert.ok(brokenLimits(name,food(values)).includes(rule),name);
});
test('real foods at the edge pass',()=>{
 for(const [name,values] of [['olive oil',{kcal:884,p:0,f:100,c:0}],['table salt',{kcal:0,p:0,f:0,c:0,sodium:38758}],['espresso',{kcal:9,p:.1,f:.2,c:1.7,caffeine:212}],['energy drink',{kcal:45,p:0,f:0,c:11,caffeine:32}],['wheat bran',{kcal:216,p:15.6,f:4.3,c:64.5,fibre:42.8}],['whisky',{kcal:250,p:0,f:0,c:0}],['red wine',{kcal:85,p:.1,f:0,c:2.6,alcohol:10.6}],['instant coffee powder',{kcal:353,p:12,f:.5,c:75,caffeine:3142}],['coffee cake',{kcal:418,p:7,f:23,c:47}]])assert.deepEqual(brokenLimits(name,food(values,name)),[],name);
 assert.deepEqual(brokenLimits('honey',food({kcal:430,p:.4,f:0,c:117}),'ml'),[],'100 ml of syrup weighs more than 100 g');
});
test('476 mg of caffeine in one macchiato is refused, a double espresso and an energy drink are not',()=>{
 const espresso=food({kcal:9,p:.1,f:.2,c:1.7,caffeine:212}),of=(name,ml)=>brokenLimits(name,espresso,'g',drinkSize(name,ml+' ml',ml).drinkMl);
 assert.deepEqual(of('caramel macchiato',225),['caffeine']);assert.deepEqual(of('macchiato',60),[]);assert.deepEqual(of('double espresso',70),[]);
 assert.deepEqual(brokenLimits('energy drink',food({kcal:45,caffeine:32})),[]);
 assert.deepEqual(drinkSize('latte','1 cup',240),{drinkMl:240});assert.deepEqual(drinkSize('latte','350 ml',360),{drinkMl:350});assert.deepEqual(drinkSize('latte',null,null),{});assert.deepEqual(drinkSize('coffee cake','1 slice',80),{});
});
test('the matcher takes the next record when the first is impossible, and says why when none is left',async()=>{
 const bad={...food({kcal:9,p:.1,f:.2,c:1.7,caffeine:212},'Beverages, coffee, brewed, espresso'),fdcId:11},good={...food({kcal:50,p:3,f:2,c:5,caffeine:30},'Coffee, macchiato'),fdcId:12};
 const run=foods=>matchFood('caramel macchiato','',{search:async()=>foods,choose:async(_n,_c,offered)=>({id:offered[0]?.fdcId??null,query:null,reason:'chosen'})},undefined,{caption:'',names:['caramel macchiato'],portionText:'225 ml',drinkMl:225});
 assert.equal((await run([bad,good])).food.fdcId,12);const none=await run([bad]);assert.equal(none.food,null);assert.match(none.reason,/impossible-number:caffeine/);
});
test('a stored impossible caffeine figure reads as unknown, not as a thousand',()=>{
 const drink=value=>drinksFromItems([{id:'a',name:'Coffee',portion_text:'240 ml',portion_grams:240,food_category:'coffee',micronutrients:[{nutrientId:1057,nutrientName:'Caffeine',unitName:'MG',value,basis:'portion'}]}])[0];
 assert.equal(drink(1000).caffeineMg,1000);assert.equal(drink(1400).caffeineUnknown,true);assert.equal(drink(1400).amount,null);
});

test('a strong drink whose alcohol nobody stated is not refused for its calories',()=>{
 const drink=(kcal,carbs=0,foodCategory)=>({description:'Model estimate',foodCategory,foodNutrients:[[1008,kcal],[1003,0],[1004,0],[1005,carbs]].map(([nutrientId,value])=>({nutrientId,value,unitName:nutrientId===1008?'KCAL':'G'}))});
 for(const [name,kcal,carbs] of [['Soju',130],['Shochu',146],['Bourbon',250],['Scotch',250],['Cognac',235],['Mezcal',231],['Prosecco',80,2],['Champagne',80,2],['Sherry',117,2],['Vermouth',150,13],['Dry martini',220,1],['Espresso martini',190,15],['Negroni',190,14],['Mojito',90,5],['Aperol spritz',90,10],['Whisky highball',70],['Hard seltzer',29,1],['IPA',60,4],['Pilsner',45,3],['Chuhai',50,3],['Umeshu',156,20],['Makgeolli',54,4],['焼酎',146],['梅酒',156,20]])assert.deepEqual(brokenLimits(name,drink(kcal,carbs)),[],name);
 assert.deepEqual(brokenLimits('House special',drink(230,0,'Liquor and Cocktails')),[],'its category says so');
 assert.deepEqual(brokenLimits('Orange juice',drink(230,0,'Fruit juice')),['energy-over-macros']);
});
test('an alcoholic drink with an impossible caffeine figure says unknown on the card, for the day and in the table',async()=>{
 const caffeine=value=>({nutrientId:1057,nutrientName:'Caffeine',unitName:'MG',value,basis:'portion'}),alcohol={nutrientId:1018,nutrientName:'Alcohol, ethyl',unitName:'G',value:14,basis:'portion'};
 const item=mg=>({id:'item',name:'Espresso martini',portion_text:'120 ml',portion_grams:120,food_category:'liquor and cocktails',source_ref:'1',calories:200,protein_g:0,carbs_g:15,fat_g:0,fibre_g:0,sugar_g:0,sodium_mg:0,micronutrients:[caffeine(mg),alcohol]});
 const [row]=drinksFromItems([item(1400)]);assert.equal(row.kind,'alcohol');assert.equal(row.amount,14);assert.equal(row.caffeineMg,0);assert.equal(row.caffeineUnknown,true);
 assert.equal('caffeineUnknown' in drinksFromItems([item(90)])[0],false);
 const {withAlcoholNutrition}=await import('../src/lib/intake/hydration.ts');const {intakeDaySummary}=await import('../src/lib/intake/day-summary.ts');const {groupIntakeByDay}=await import('../src/lib/intake/intake.ts');
 const day=async mg=>{const {id,name,portion_grams,...nutrition}=item(mg),query={select:()=>query,in:()=>query,abortSignal:async()=>({data:[{id,name,portion_grams,item_nutrition:{post_item_id:id,...nutrition}}],error:null})};return withAlcoholNutrition({from:()=>query},[{kind:'alcohol',amount:14,ml:120,post_item_id:'item',logged_at:'2026-01-01T12:00:00Z'}]);};
 const wrong=await day(1400),right=await day(90);
 assert.equal(intakeDaySummary(wrong).caffeine,0);assert.equal(intakeDaySummary(wrong).caffeineUnknown,true);assert.equal(groupIntakeByDay(wrong,s=>s.slice(0,10)).get('2026-01-01').caffeineUnknown,true);
 assert.equal(intakeDaySummary(right).caffeine,90);assert.equal(intakeDaySummary(right).caffeineUnknown,false);
 const {nutritionTableRows}=await import('../src/lib/nutrition/table.ts');const {nutritionTranslator}=await import('../src/i18n/nutrition.ts');const {nutrientsTranslator}=await import('../src/i18n/nutrients.ts');
 const shown=mg=>nutritionTableRows([item(mg)],nutritionTranslator('en'),nutrientsTranslator('en'),'en').find(r=>r.name===nutrientsTranslator('en')('nutrient_1057')).value;
 assert.equal(shown(1400),null);assert.equal(shown(90),90);
});
