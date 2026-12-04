import test from 'node:test';import assert from 'node:assert/strict';
import {sharedNutrition,sharedPotMarker} from '../src/lib/nutrition/hot-pot.ts';
import {mealSources} from '../src/lib/nutrition/meal-sources.ts';
import {rescaleStoredNutrition} from '../src/lib/nutrition/totals.ts';
import {nutritionUnavailable} from '../src/lib/nutrition/available.ts';
import {priorNutritionTrusted} from '../src/lib/pipeline/prior-nutrition.ts';
import {certifiedPriorNutrition} from '../src/lib/pipeline/prior-version.ts';
import {recordMetadata} from '../src/lib/fdc/record-metadata.ts';
import {parseUnavailable} from '../src/lib/fdc/unavailable.ts';
import {foodApproximation} from '../src/lib/fdc/approximation-metadata.ts';
import {drinksFromItems} from '../src/lib/intake/drinks-from-items.ts';
import {itemWaterMl} from '../src/lib/intake/hydration.ts';

test('policy marker readers keep zero nutrition without a food-record citation, fallback fact or drink',()=>{
 const nutrition=sharedNutrition('broth',{source_ref:'173227',calories:30});
 const item={id:'broth',name:'Broth',post_item_id:'broth',portion_grams:100,portion_text:'100 ml',...nutrition};
 assert.deepEqual(mealSources([item]),[]);assert.equal(nutritionUnavailable(item),false);
 assert.equal(parseUnavailable(item.source_ref),null);assert.equal(foodApproximation(item),null);
 assert.equal(priorNutritionTrusted([{name:item.name,item_nutrition:nutrition}]),false);
 assert.equal(certifiedPriorNutrition([nutrition]),false);
 assert.deepEqual(recordMetadata({description:'Stored broth',dataType:'Foundation'},item.source_ref),{record_description:null,record_data_type:null});
 assert.deepEqual(drinksFromItems([{...item,food_category:'water'}]),[]);assert.equal(itemWaterMl(item),0);
 const resized=rescaleStoredNutrition(item,100,200);
 assert.equal(resized.source_ref,item.source_ref);assert.equal(resized.calories,0);assert.equal(resized.protein_g,0);
 assert.deepEqual(sharedPotMarker(JSON.parse(JSON.stringify(item)).source_ref).original,{source_ref:'173227',calories:30});
});
