import test from 'node:test';import assert from 'node:assert/strict';
import {encodeCacheFood,decodeCacheFood} from '../src/lib/fdc/cache.ts';
import {parseFoodDetail} from '../src/lib/fdc/client.ts';
import {scaleNutrition} from '../src/lib/fdc/nutrients.ts';
test('the compact cache retains every mapped nutrient and portion but drops unused USDA metadata',()=>{
 const raw={fdcId:77,description:'Rice',additionalDescriptions:'Cooked rice',dataType:'Foundation',foodCategory:{description:'Grains'},publicationDate:'2020-01-01',foodNutrients:[{nutrient:{id:1008,name:'Energy',unitName:'KCAL'},amount:130},{nutrient:{id:1092,name:'Potassium',unitName:'MG'},amount:30}],foodPortions:[{amount:1,gramWeight:150,measureUnit:{name:'cup'}}]};
 const parsed=parseFoodDetail(raw,77),packed=encodeCacheFood(parsed),restored=decodeCacheFood(JSON.parse(JSON.stringify(packed)));
 assert.deepEqual(scaleNutrition(restored,200),scaleNutrition(parsed,200));assert.deepEqual(restored.portions,parsed.portions);
 assert.equal(packed.publicationDate,undefined);assert.equal(packed.foodNutrients,undefined);assert.deepEqual(packed.nutrients,[[1008,'Energy','KCAL',130],[1092,'Potassium','MG',30]]);
});
test('old nutrient objects and malformed tuples cannot be read as the new cache contract',()=>{
 const base={fdcId:77,description:'Rice',dataType:'Foundation'};
 for(const payload of [{...base,foodNutrients:[]},{...base,nutrients:[[1008,'Energy','KCAL']]},{...base,nutrients:[[1008,'Energy','KCAL','130']]},{...base,nutrients:[[1008,'Energy','KCAL',NaN]]}])assert.throws(()=>decodeCacheFood(payload),/Invalid USDA cache/);
});
