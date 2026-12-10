// Existing fixtures describe USDA records; store them using the current cache contract.
import {DECLARED_PORTION_FORMAT} from '../../src/lib/nutrition/units.ts';
import {encodeCacheFood} from '../../src/lib/fdc/cache.ts';
import {parseFoodDetail,foodCategory} from '../../src/lib/fdc/client.ts';
export function fixtureCache(entry){
 if(entry.kind==='fdc-detail-v1')return {...entry,kind:'fdc-detail-v2',declaredPortionFormat:DECLARED_PORTION_FORMAT,payload:encodeCacheFood(parseFoodDetail(entry.payload,entry.fdcId))};
 if(entry.kind==='fdc-search-v3')return {...entry,kind:'fdc-search-v4',payload:{foods:entry.payload.foods.map(food=>encodeCacheFood({...food,foodCategory:foodCategory(food),foodNutrients:food.foodNutrients.filter(n=>typeof n.nutrientId==='number'&&typeof n.nutrientName==='string'&&typeof n.unitName==='string'&&typeof n.value==='number')}))}};
 throw Error('Unexpected fixture cache kind');
}
