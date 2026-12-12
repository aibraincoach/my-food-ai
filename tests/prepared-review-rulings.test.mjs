import test from 'node:test';
import assert from 'node:assert/strict';
import {preparedKind,preparedReferenceRefusal,UNIVERSAL_DENSITY_CEILING} from '../src/lib/fdc/prepared-reference.ts';
const food=(description,energy,dataType='SR Legacy')=>({fdcId:171400,description,dataType,foodNutrients:[{nutrientId:1008,nutrientName:'Energy',unitName:'KCAL',value:energy}]});
test('SR28 tallow902 remains available; universal910 boundary passes and911 refuses',()=>{
 assert.equal(UNIVERSAL_DENSITY_CEILING,910);
 for(const energy of [902,910])assert.equal(preparedReferenceRefusal('beef tallow',food('Fat, beef tallow',energy)),null);
 assert.equal(preparedReferenceRefusal('beef tallow',food('Fat, beef tallow',911)),'density');
});
test('dry snack forms do not inherit cooked-grain ceilings from their ingredients',()=>{
 for(const name of ['Rice crackers','Rice cakes','Pasta chips','Rice crisps','Rice puffs','Rice cereal bars','Fried pasta-snack!']){
  assert.equal(preparedKind(name),null,name);
  assert.equal(preparedReferenceRefusal(name,food(name,450)),null,name);
  assert.equal(preparedReferenceRefusal(name,food(name,911)),'density',name);
 }
});
test('compound cooked dishes retain a300 ceiling and side crackers do not exempt soup',()=>{
 for(const [name,description] of [['Curry rice','Rice, curry, cooked'],['Beef stew with rice','Stew, beef']]){
  assert.ok(['cookedGrain','mixedDish'].includes(preparedKind(name)));
  assert.equal(preparedReferenceRefusal(name,food(description,300)),null);
  assert.equal(preparedReferenceRefusal(name,food(description,301)),'density');
 }
 assert.equal(preparedKind('Soup with rice crackers'),'soup');
 assert.equal(preparedReferenceRefusal('Soup with rice crackers',food('Soup, prepared',201)),'density');
});
test('record prepared-with-water or reconstituted state passes; dry or future-preparation soup stays refused',()=>{
 for(const description of ['Soup, dry, prepared with water','Soup, dehydrated, reconstituted','Soup, powder, rehydrated'])assert.equal(preparedReferenceRefusal('Soup',food(description,60)),null,description);
 for(const description of ['Soup, dry','Soup, powder','Soup, dry, add water','Soup, requires preparation','Soup, raw, prepared with water'])assert.notEqual(preparedReferenceRefusal('Soup',food(description,60)),null,description);
});
