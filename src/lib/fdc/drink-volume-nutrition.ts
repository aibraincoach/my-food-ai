import {isDrinkItem} from '@/lib/intake/drinks-from-items';
import {photoDrinkVolume} from '@/lib/intake/drink-volume';
import {TEA_REFERENCES} from '@/lib/intake/tea-references';
import type {SupabaseClient} from '@supabase/supabase-js';
import {getFoodById,type FdcFood} from './client';
import {nutritionBasis,scaleNutrition} from './nutrients';
import type {UnavailableReason} from './unavailable';
import {gramsFromDeclaredPortion} from '@/lib/nutrition/units';
export function matchedDrinkVolume(name:string,portionText:string|null|undefined,foodCategory?:string|null):number|null{
 return isDrinkItem({name,food_category:foodCategory})?photoDrinkVolume(portionText):null;
}
// The #1508 parser and full-record reader are the only ml -> g path. A search
// result or estimate alone never supplies an implicit beverage density.
export async function resolveDrinkVolumeNutrition(admin:SupabaseClient,food:FdcFood|null,ml:number,unavailable:UnavailableReason|null=null,signal?:AbortSignal){
 if(!food)return {grams:null,scaled:scaleNutrition(null,null,unavailable)};
 const tea=Object.values(TEA_REFERENCES).find(r=>r.fdcId===food.fdcId&&r.description===food.description);
 if(tea){const grams=ml*tea.gramsPerMl;return {grams,scaled:scaleNutrition(food,grams)}}
 if(nutritionBasis(food)==='ml')return {grams:null,scaled:scaleNutrition(food,ml,null,'ml')};
 if(food.approximation?.kind==='estimate'||food.fdcId<=0)return {grams:null,scaled:scaleNutrition(food,null)};
 const detail=food.declaredPortions!==undefined?food:await getFoodById(admin,food.fdcId,signal,{requireDeclaredPortions:true});
 const quantity=detail.description===food.description?gramsFromDeclaredPortion(ml,'ml',detail.declaredPortions??[]):null;
 if(!quantity)return {grams:null,scaled:scaleNutrition(food,null)};
 return {grams:quantity.grams,scaled:scaleNutrition({...detail,...(food.approximation?{approximation:food.approximation}:{})},quantity.grams)};
}
