import test from'node:test';import assert from'node:assert/strict';import{drinksFromItems}from'../src/lib/intake/drinks-from-items.ts';import{itemAlcoholUnknown}from'../src/lib/intake/alcohol.ts';
const drink={id:'wine',name:'Wine',food_category:'wine',portion_text:'150 ml',portion_grams:null};
test('unknown alcohol in any ordinary alcoholic item is excluded, never made into a fictitious gram',()=>{
 for(const micronutrients of[[],[{nutrientId:1018,basis:'portion',value:null}]]){assert.equal(itemAlcoholUnknown({...drink,micronutrients}),true);assert.deepEqual(drinksFromItems([{...drink,micronutrients}]),[]);}
 const known={...drink,micronutrients:[{nutrientId:1018,basis:'portion',value:12}]};assert.equal(itemAlcoholUnknown(known),false);assert.equal(drinksFromItems([known])[0].amount,12);assert.equal(drinksFromItems([known,{...drink,id:'unknown',micronutrients:[]}]).reduce((sum,d)=>sum+(d.alcoholG??0),0),12);
});
test('an explicitly measured zero is not unknown and creates no alcohol gram',()=>{const knownZero={...drink,micronutrients:[{nutrientId:1018,basis:'portion',value:0}]};assert.equal(itemAlcoholUnknown(knownZero),false);const row=drinksFromItems([knownZero])[0];assert.equal(row.kind,'water');assert.equal(row.ml,150);assert.equal(row.alcoholG,0);});
