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
import {freshAnalysisHarness} from './fixtures/fresh-analysis-module.mjs';

test('policy marker readers keep zero nutrition without a food-record citation, fallback fact or drink',()=>{
 const nutrition=sharedNutrition('broth',{source_ref:'173227',calories:30});
 const item={id:'broth',name:'Broth',post_item_id:'broth',portion_grams:100,portion_text:'100 ml',...nutrition};
 assert.deepEqual(mealSources([item]),[]);assert.equal(nutritionUnavailable(item),false);
 assert.deepEqual(mealSources([item,{name:'Pork',source_ref:'173227'}]),[{kind:'usda',foods:['Pork']}]);
 assert.equal(parseUnavailable(item.source_ref),null);assert.equal(foodApproximation(item),null);
 assert.equal(priorNutritionTrusted([{name:item.name,item_nutrition:nutrition}]),false);
 assert.equal(certifiedPriorNutrition([nutrition]),false);
 assert.deepEqual(recordMetadata({description:'Stored broth',dataType:'Foundation'},item.source_ref),{record_description:null,record_data_type:null});
 assert.deepEqual(drinksFromItems([{...item,food_category:'water'}]),[]);assert.equal(itemWaterMl(item),0);
 const resized=rescaleStoredNutrition(item,100,200);
 assert.equal(resized.source_ref,item.source_ref);assert.equal(resized.calories,0);assert.equal(resized.protein_g,0);
 assert.deepEqual(sharedPotMarker(JSON.parse(JSON.stringify(item)).source_ref).original,{source_ref:'173227',calories:30});
});

test('the real copied fresh-persistence branch preserves a shared marker without a lookup or record pair',async()=>{
 const nutrition=sharedNutrition('broth',{source_ref:'173227',calories:30});
 const named={postId:'post',caption:'Hot pot',regions:[],captionOnly:[{name:'Broth',portionText:'100 g',portionGrams:100}],summary:'Broth',identification:{model:'fixture',host:'meta',openFailed:false}};
 const h=freshAnalysisHarness('src/lib/pipeline/persist.ts',null,named);await h.exports.persistAnalysis(h.admin,h.named,[nutrition],'job');
 const row=h.writes.find(w=>w.name==='persist_analysis_with_facts').args.p_items[0];
 assert.equal(row.nutrition.source_ref,nutrition.source_ref);assert.equal(row.nutrition.calories,0);assert.equal(row.nutrition.record_description,null);assert.equal(row.nutrition.record_data_type,null);assert.equal(h.matches.length,0);assert.deepEqual(mealSources([{name:row.name,...row.nutrition}]),[]);
});
