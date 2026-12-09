import type {createMealFoodMatcher} from '@/lib/fdc/meal-match';
import type {SupabaseClient} from '@supabase/supabase-js';
import type {StoredNutrient} from './totals';
import {excludeSharedItem,sharedPotKind,sharedNutrition,thinPotPortion,type PotItem,type PotContext,type SharedNutrition} from '@/lib/nutrition/hot-pot';
import {resolveFoodMatchDetailed} from '@/lib/fdc/match';
import {scaleNutrition} from '@/lib/fdc/nutrients';
import {recordMetadata} from '@/lib/fdc/record-metadata';
import {recordCall} from '@/lib/trace/record';
/** Shared fresh-photo policy. Reuse/correction decisions remain with their owners. */
export async function resolveFreshNutrition(admin:SupabaseClient,item:PotItem,context:PotContext,signal:AbortSignal,original:SharedNutrition|null=null,matchFood?:ReturnType<typeof createMealFoodMatcher>){
 const excluded=excludeSharedItem(item.name,context),portion=thinPotPortion(item,context);
 if(excluded||portion.adjusted)await recordCall('fdc',{event:'hot_pot_policy',name:item.name,modelGrams:item.portionGrams},async()=>({excluded,...portion}),value=>({text:value}));
 if(excluded)return{grams:portion.grams,nutrition:sharedNutrition(sharedPotKind(item.name)!,original)};
 const options={approximate:true,portionText:item.portionText,mealNames:context.names};
 const match=await (matchFood?matchFood(item.name,context.caption,signal,options):resolveFoodMatchDetailed(admin,item.name,context.caption,signal,options));
 const n=scaleNutrition(match.food,portion.grams,match.unavailable);
 return{grams:portion.grams,nutrition:{calories:n.calories,protein_g:n.proteinG,carbs_g:n.carbsG,fat_g:n.fatG,fibre_g:n.fibreG,sugar_g:n.sugarG,sodium_mg:n.sodiumMg,micronutrients:n.micronutrients as StoredNutrient[],source_ref:n.sourceRef,food_category:n.foodCategory??null,resolution:match.resolution??null,...recordMetadata(match.food,n.sourceRef)}};
}
