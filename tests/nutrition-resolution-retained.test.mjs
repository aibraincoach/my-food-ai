import test from 'node:test';
import assert from 'node:assert/strict';
import {retainedNutrition,carryLeftovers} from '../src/lib/pipeline/leftovers.ts';
import {FOOD_MATCH_VERSION} from '../src/lib/fdc/version.ts';
test('correction and leftover retention preserve existing facts without inventing old ones',()=>{
 const resolution={source:'selected',name:'Rice',reference:'7',matcherVersion:FOOD_MATCH_VERSION};
 const prior={id:'item',name:'Rice',portion_grams:80,portion_text:'80 g',calories:104,protein_g:2,carbs_g:20,fat_g:0,fibre_g:0,sugar_g:0,sodium_mg:0,micronutrients:[],source_ref:'7',resolution,not_eaten_grams:20,not_eaten_calories:26};
 assert.deepEqual(retainedNutrition(prior).resolution,resolution);
 assert.deepEqual(carryLeftovers({name:'Rice',portion_grams:100,portion_text:'100 g',nutrition:retainedNutrition(prior)},prior).nutrition.resolution,resolution);
 assert.equal(retainedNutrition({...prior,resolution:undefined}).resolution,null);
});
