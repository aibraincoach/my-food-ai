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
