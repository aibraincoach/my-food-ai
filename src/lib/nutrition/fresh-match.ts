import {resolveMatchedDrinkNutrition} from '@/lib/fdc/drink-volume-nutrition';
import {photoDrinkVolume} from '@/lib/intake/drink-volume';
import {createMealReferenceMatcher} from '@/lib/mext/meal-match';
import {foodSourceContext,readJapaneseName} from '@/lib/mext/context';
import {scaleFoodReference} from '@/lib/mext/resolve';
import type {SupabaseClient} from '@supabase/supabase-js';
import type {StoredNutrient} from './totals';
import {uncountedKind} from '@/lib/nutrition/uncounted';
import {drinkSize} from '@/lib/nutrition/limits';
import {edibleWeightUnknown,type InediblePart} from '@/lib/nutrition/edible-weight';
import {sharedNutrition,thinPotPortion,type PotItem,type PotContext,type SharedNutrition} from '@/lib/nutrition/hot-pot';
import {recordCall} from '@/lib/trace/record';
/** Shared fresh-photo policy. Reuse/correction decisions remain with their owners. */
export async function resolveFreshNutrition(admin:SupabaseClient,item:PotItem & {name_ja?:string;inediblePart?:InediblePart|null},context:PotContext,signal:AbortSignal,original:SharedNutrition|null=null,matchFood?:ReturnType<typeof createMealReferenceMatcher>,authorLocale?:string|null){
 const excluded=uncountedKind(item.name,context),portion=thinPotPortion(item,context);
 if(excluded||portion.adjusted)await recordCall('fdc',{event:'hot_pot_policy',name:item.name,modelGrams:item.portionGrams},async()=>({excluded:Boolean(excluded),...portion}),value=>({text:value}));
 if(excluded)return{grams:portion.grams,nutrition:{...sharedNutrition(excluded,original),...(authorLocale==='ja'?{name_ja:readJapaneseName(item.name_ja)}:{})}};
 const options={approximate:true,allowVolume:photoDrinkVolume(item.portionText)!==null,portionText:item.portionText,mealNames:context.names,...drinkSize(item.name,item.portionText,portion.grams)};
 const match=edibleWeightUnknown(item.name,item.inediblePart,item.portionText)?{food:null,reference:null,resolution:null,unavailable:{code:'edible_weight_unknown' as const,detail:''}}:await (matchFood??createMealReferenceMatcher(admin))(item.name,context.caption,signal,options,foodSourceContext(authorLocale,item.name_ja));
 const volume=match.reference?.source==='mext'?null:await resolveMatchedDrinkNutrition(admin,match.food,item.name,item.portionText,portion.grams,match.unavailable,signal);
 const n=volume?.scaled??scaleFoodReference(match.reference??(match.food?{source:'usda',food:match.food}:null),portion.grams,match.unavailable);
 return{grams:volume?volume.grams:portion.grams,portionText:volume?.portionText??item.portionText,nutrition:{...(authorLocale==='ja'?{name_ja:readJapaneseName(item.name_ja)}:{}),calories:n.calories,protein_g:n.proteinG,carbs_g:n.carbsG,fat_g:n.fatG,fibre_g:n.fibreG,sugar_g:n.sugarG,sodium_mg:n.sodiumMg,micronutrients:n.micronutrients as StoredNutrient[],source_ref:n.sourceRef,food_category:n.foodCategory??null,resolution:match.resolution??null,record_description:n.recordDescription,record_data_type:n.recordDataType}};
}
