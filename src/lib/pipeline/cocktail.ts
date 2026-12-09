import type{SupabaseClient}from'@supabase/supabase-js';
import type{NamedPost}from'./analyze';
import type{CocktailMatch,RecipeIngredient}from'@/lib/intake/cocktail-recipes';
import{COCKTAIL_REFERENCES}from'@/lib/intake/cocktail-recipes';
import{selectedResolution}from'@/lib/nutrition/resolution';
import{getFoodById}from'@/lib/fdc/client';
import{nutritionBasis,scaleNutrition,type ScaledNutrition}from'@/lib/fdc/nutrients';
import{gramsFromDeclaredPortion}from'@/lib/nutrition/units';
import type{NutritionResolution}from'@/lib/nutrition/resolution';
import{recordMetadata}from'@/lib/fdc/record-metadata';

export function cocktailNamedPost(postId:string,userId:string,match:CocktailMatch):NamedPost{
 const ingredients=match.kind==='recipe'?match.recipe.ingredients:null;
 return{postId,userId,photoWidth:0,photoHeight:0,regions:[],cocktail:match,
  captionOnly:ingredients?ingredients.map(i=>({regionIndex:null,name:i.name,portionText:recipePortionText(i),portionGrams:null,confidence:1})):[{regionIndex:null,name:`${match.kind==='unknown'?match.name:''} (unknown cocktail)`,portionText:'amount not specified',portionGrams:null,confidence:null}],
  summary:'',needsInput:null};
}
export function recipePortionText(i:RecipeIngredient):string{
 return i.amount===null?'top up, amount not specified':`${i.amount} ${i.unit}${i.unit==='sprig'||i.unit==='wedge'?(i.amount===1?'':'s'):''}`;
}
export async function resolveCocktailIngredient(admin:SupabaseClient,i:RecipeIngredient,signal:AbortSignal):Promise<{scaled:ScaledNutrition;grams:number|null;portionText:string;resolution:NutritionResolution|null;metadata:ReturnType<typeof recordMetadata>}>{
 const portionText=recipePortionText(i);
 if(i.amount===null&&i.zeroKcal)return{scaled:{calories:0,proteinG:0,carbsG:0,fatG:0,fibreG:0,sugarG:0,sodiumMg:0,micronutrients:[],sourceRef:'recipe:soda-water',foodCategory:'water',recordDescription:null,recordDataType:null},grams:null,portionText,resolution:null,metadata:recordMetadata(null,'recipe:soda-water')};
 const pin=COCKTAIL_REFERENCES[i.name];
 const unknown=(detail:string)=>({scaled:scaleNutrition(null,null,{code:'no_match',detail,foodCategory:i.alcoholic?'liquor and cocktails':undefined}),grams:null,portionText:i.unit==='sprig'?'amount not specified (mint)':portionText,resolution:null,metadata:recordMetadata(null,null)});
 if(!pin||'unavailable'in pin)return unknown(pin&&'unavailable'in pin?pin.unavailable:'Recipe reference has not been verified.');
 const detail=await getFoodById(admin,pin.fdcId,signal,{requireDeclaredPortions:true});
 if(detail.description!==pin.recordName)return unknown('The pinned USDA record identity changed; nutrition is unavailable.');
 const verified=detail.declaredPortions?.find(p=>p.unit===pin.portion.unit&&p.amount===pin.portion.amount&&p.gramWeight===pin.portion.gramWeight&&p.description===pin.portion.description);
 if(!verified)return unknown('The pinned USDA declared portion changed or is absent; nutrition is unavailable.');
 if(i.amount===null||i.unit==='unspecified')return unknown('The recipe does not specify this ingredient amount.');
 const quantity=gramsFromDeclaredPortion(i.amount,i.unit,[verified]);
 if(!quantity)return unknown('The USDA reference declares no weight for this recipe quantity; nutrition is unknown.');
 const food=pin.approximation?{...detail,approximation:{kind:'closest' as const,basis:pin.approximation}}:detail;
 // Record the actual USDA pair used, not an assumed beverage density.
 console.info('Recipe USDA portion',{fdcId:food.fdcId,unit:i.unit,amount:i.amount,portion:quantity.portion,grams:quantity.grams});
 const scaled=i.unit==='ml'&&nutritionBasis(food)==='ml'?scaleNutrition(food,i.amount,null,'ml'):scaleNutrition(food,quantity.grams);
 return{scaled:{...scaled,...(i.alcoholic?{foodCategory:'liquor and cocktails'}:{})},grams:quantity.grams,portionText,resolution:selectedResolution(i.name,String(pin.fdcId)),metadata:recordMetadata(food,scaled.sourceRef)};
}
