import test from'node:test';import assert from'node:assert/strict';
import{drinkCorrectionSentence,readDrinkCorrection,exactDrinkCorrections}from'../src/lib/intake/meal-drink-correction.ts';
import{drinksFromItems}from'../src/lib/intake/drinks-from-items.ts';
test('typed drink fields survive the fixed sentence and model mismatch stops before save',()=>{
 const expected={index:0,previousName:'Coffee ("large")',name:'My morning drink',ml:250,caffeineMg:75};const sentence=drinkCorrectionSentence(expected);assert.deepEqual(readDrinkCorrection(sentence),expected);
 const items=[{name:expected.name,portion_text:'250 ml',region_index:0}];let saved=0;
 const persist=response=>{exactDrinkCorrections([expected],[{name:expected.previousName}],response,items);saved++;};
 for(const change of[{ml:249},{caffeineMg:74},{name:'Other drink'}])assert.throws(()=>persist([{...expected,...change}]),/drink_correction_not_exact/);
 assert.equal(saved,0);persist([expected]);assert.equal(saved,1);assert.equal(readDrinkCorrection('ordinary correction'),null);
});
test('explicit entered caffeine contributes exact day intake even under a custom drink name',()=>{
 const drink=drinksFromItems([{id:'item',name:'My morning drink',portion_text:'250 ml',portion_grams:null,food_category:'Beverages',source_ref:'user:drink-correction:item',micronutrients:[{nutrientId:1057,value:75,basis:'portion',userEntered:true}]}])[0];assert.equal(drink.ml,250);assert.equal(drink.caffeineMg,75);assert.equal(drink.amount,75);
});

test('noncanonical manually typed comments remain ordinary correction text',()=>{
 const sentence=drinkCorrectionSentence({index:0,previousName:'Coffee',name:'Coffee',ml:250,caffeineMg:75});
 assert.equal(readDrinkCorrection(sentence.replace('item 1','item 01')),null);
 assert.equal(readDrinkCorrection(sentence.replace('"Coffee"','"Coffee\\q"')),null);
});
