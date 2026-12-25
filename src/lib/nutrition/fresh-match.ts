import {resolveMatchedDrinkNutrition} from '@/lib/fdc/drink-volume-nutrition';
import {photoDrinkVolume} from '@/lib/intake/drink-volume';
import {createMealFoodMatcher} from '@/lib/fdc/meal-match';
import {searchName,readJapaneseName} from '@/lib/foods/japanese-name';
import {scaleNutrition} from '@/lib/fdc/nutrients';
import type {SupabaseClient} from '@supabase/supabase-js';
import type {StoredNutrient} from './totals';
import {excludeSharedItem,sharedPotKind,sharedNutrition,thinPotPortion,type PotItem,type PotContext,type SharedNutrition} from '@/lib/nutrition/hot-pot';
import {recordCall} from '@/lib/trace/record';
/** Shared fresh-photo policy. Reuse/correction decisions remain with their owners. */
export async function resolveFreshNutrition(admin:SupabaseClient,item:PotItem & {name_ja?:string},context:PotContext,signal:AbortSignal,original:SharedNutrition|null=null,matchFood?:ReturnType<typeof createMealFoodMatcher>,authorLocale?:string|null){
 const excluded=excludeSharedItem(item.name,context),portion=thinPotPortion(item,context);
 if(excluded||portion.adjusted)await recordCall('fdc',{event:'hot_pot_policy',name:item.name,modelGrams:item.portionGrams},async()=>({excluded,...portion}),value=>({text:value}));
 if(excluded)return{grams:portion.grams,nutrition:{...sharedNutrition(sharedPotKind(item.name)!,original),...(authorLocale==='ja'?{name_ja:readJapaneseName(item.name_ja)}:{})}};
 const options={approximate:true,allowVolume:photoDrinkVolume(item.portionText)!==null,portionText:item.portionText,mealNames:context.names,japaneseName:searchName(authorLocale,item.name_ja)};
 const match=await (matchFood??createMealFoodMatcher(admin))(item.name,context.caption,signal,options);
 const volume=await resolveMatchedDrinkNutrition(admin,match.food,item.name,item.portionText,portion.grams,match.unavailable,signal);
 const n=volume?.scaled??scaleNutrition(match.food,portion.grams,match.unavailable);
 return{grams:volume?volume.grams:portion.grams,portionText:volume?.portionText??item.portionText,nutrition:{...(authorLocale==='ja'?{name_ja:readJapaneseName(item.name_ja)}:{}),calories:n.calories,protein_g:n.proteinG,carbs_g:n.carbsG,fat_g:n.fatG,fibre_g:n.fibreG,sugar_g:n.sugarG,sodium_mg:n.sodiumMg,micronutrients:n.micronutrients as StoredNutrient[],source_ref:n.sourceRef,food_category:n.foodCategory??null,resolution:match.resolution??null,record_description:n.recordDescription,record_data_type:n.recordDataType}};
}
