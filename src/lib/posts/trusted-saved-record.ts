import type {SupabaseClient} from '@supabase/supabase-js';
import type {FdcFood} from '@/lib/fdc/client';
import {scaleNutrition,nutritionBasis,type ScaledNutrition} from '@/lib/fdc/nutrients';
import {recordMetadata} from '@/lib/fdc/record-metadata';
import {gramsFromDeclaredPortion,US_FL_OZ_ML,type DeclaredPortion} from '@/lib/nutrition/units';
import {parseUnavailable} from '@/lib/fdc/unavailable';
import {readResolution,resolutionTrusted} from '@/lib/nutrition/resolution';
import {drinksFromItems} from '@/lib/intake/drinks-from-items';
import {WINE_REFERENCES} from '@/lib/pipeline/wine';
import {COCKTAIL_REFERENCES} from '@/lib/intake/cocktail-recipes';
import {CHAMPAGNE_TYPICAL_ABV} from '@/lib/intake/wine-label';
import {retainedMextFood} from '@/lib/mext/match';
import {scaleMextNutrition} from '@/lib/mext/nutrients';
import type {MextRecord} from '@/lib/mext/record';
import {TEA_REFERENCES} from '@/lib/intake/tea-references';
import {resolveDrinkFacts,type DrinkInput} from '@/lib/intake/post-drink';
export type SavedRecordSource={id:string;name:string;source_ref:string|null;record_description:string|null;record_data_type:string|null;food_category?:string|null;resolution:unknown};
type Item={name:string;portion_grams:number|null;portion_text:string|null;nutrition:Record<string,unknown>};
type Reader=(id:number)=>Promise<FdcFood>;
export function storedResolved(n:ScaledNutrition,food:FdcFood|null,resolution:unknown=null):Record<string,unknown>{
 return{calories:n.calories,protein_g:n.proteinG,carbs_g:n.carbsG,fat_g:n.fatG,fibre_g:n.fibreG,sugar_g:n.sugarG,sodium_mg:n.sodiumMg,micronutrients:n.micronutrients,source_ref:n.sourceRef,food_category:n.foodCategory??null,...recordMetadata(food,n.sourceRef),resolution};
}
export function unknownSavedDrink(){return storedResolved(scaleNutrition(null,null,{code:'no_match',detail:'The saved drink has no trusted current resolution.'}),null);}
function volume(text:string|null):number|null{
 const match=text&&/^(\d+(?:\.\d+)?)\s*(ml|fl oz|cup|tbsp|tsp)$/i.exec(text.trim());if(!match)return null;
 const units:Record<string,number>={ml:1,'fl oz':US_FL_OZ_ML,cup:US_FL_OZ_ML*8,tbsp:US_FL_OZ_ML/2,tsp:US_FL_OZ_ML/6};
 const ml=Number(match[1])*units[match[2].toLowerCase()];return Number.isFinite(ml)&&ml>0&&ml<=5000?ml:null;
}
function verifiedPortions(food:FdcFood,source:SavedRecordSource):DeclaredPortion[]{
 const wine=Object.values(WINE_REFERENCES).find(x=>String(x.id)===source.source_ref);
 if(wine){const p=food.declaredPortions?.find(x=>x.unit==='fl oz'&&x.amount===1&&x.gramWeight===wine.grams&&x.description===wine.description);if(food.description!==wine.name||!p)throw Error('Wine declared pair changed.');return[p];}
 const recipe=COCKTAIL_REFERENCES[source.name];
 if(recipe&&!('unavailable'in recipe)&&String(recipe.fdcId)===source.source_ref){const p=food.declaredPortions?.find(x=>x.unit===recipe.portion.unit&&x.amount===recipe.portion.amount&&x.gramWeight===recipe.portion.gramWeight&&x.description===recipe.portion.description);if(food.description!==recipe.recordName||!p)throw Error('Recipe declared pair changed.');return[p];}
 return food.declaredPortions??[];
}
export async function resolveSavedRecord(item:Item,sources:readonly SavedRecordSource[],read:Reader,readMext?:(ref:string)=>Promise<MextRecord>){
 // Snapshot values may describe the requested quantity, never the record/nutrients.
 const unavailable=sources.filter(s=>s.name===item.name&&parseUnavailable(s.source_ref));
 if(unavailable.length===1){
  const source=unavailable[0],reason={...parseUnavailable(source.source_ref)!,...(source.food_category?{foodCategory:source.food_category}:{})};
  const scaled=scaleNutrition(null,null,reason),nutrition=storedResolved(scaled,null);
  const ml=volume(item.portion_text),portion_text=ml===null?item.portion_text:`${ml} ml`;
  const intake=ml===null?[]:drinksFromItems([{id:source.id,name:item.name,portion_grams:null,portion_text,food_category:source.food_category,micronutrients:scaled.micronutrients as Parameters<typeof drinksFromItems>[0][number]['micronutrients']}]);
  return{item:{...item,portion_text,nutrition},intake};
 }
 const matches=sources.filter(s=>s.name===item.name&&resolutionTrusted(s.resolution,s.name,s.source_ref));
 if(matches.length!==1)throw Error('Trusted item record is missing or ambiguous.');
 const source=matches[0],resolution=readResolution(source.resolution)!;
 if(source.source_ref?.startsWith('mext:')){
  if(!readMext)throw Error('Trusted MEXT record reader is missing.');
  const food=retainedMextFood(await readMext(source.source_ref),item.name,source.source_ref,source.resolution);
  const grams=typeof item.portion_grams==='number'&&Number.isFinite(item.portion_grams)&&item.portion_grams>0?item.portion_grams:null;
  const scaled=scaleMextNutrition(food,grams),ml=volume(item.portion_text);
  const nutrition=storedResolved(scaled,null,{...resolution,source:'copied'});
  const portion_text=ml===null?item.portion_text:`${ml} ml`;
  const intake=ml===null?[]:drinksFromItems([{id:source.id,name:item.name,portion_grams:null,portion_text,food_category:source.food_category,micronutrients:scaled.micronutrients as Parameters<typeof drinksFromItems>[0][number]['micronutrients']}]);
  return{item:{...item,portion_grams:grams,portion_text,nutrition},intake};
 }

 if(!source.source_ref||! /^[1-9]\d*$/.test(source.source_ref))throw Error('Trusted record kind has no canonical detail reader.');
 const id=Number(source.source_ref);if(!Number.isSafeInteger(id)||id<=0)throw Error('Trusted record identity is invalid.');
 const food=await read(id);
 if(String(food.fdcId)!==source.source_ref||food.description!==source.record_description||food.dataType!==source.record_data_type)throw Error('Canonical record identity changed.');
 const portions=verifiedPortions(food,source),tea=Object.values(TEA_REFERENCES).find(t=>t.fdcId===food.fdcId&&t.description===food.description),perMl=tea?{grams:tea.gramsPerMl}:gramsFromDeclaredPortion(1,'ml',portions);
 let ml=volume(item.portion_text),grams:number|null=null;
 if(ml!==null)grams=perMl?ml*perMl.grams:null;
 else if(typeof item.portion_grams==='number'&&Number.isFinite(item.portion_grams)&&item.portion_grams>0){grams=item.portion_grams;if(perMl)ml=grams/perMl.grams;}
 if(ml!==null&&(!Number.isFinite(ml)||ml<=0||ml>5000))throw Error('Resolved volume is invalid.');
 const basis=nutritionBasis(food),wine=resolution.wine;
 const recipe=COCKTAIL_REFERENCES[source.name];
 const referenceFood=recipe&&!('unavailable'in recipe)&&String(recipe.fdcId)===source.source_ref&&recipe.approximation?{...food,approximation:{kind:'closest' as const,basis:recipe.approximation}}:food;
 const wineRecord=Boolean(wine)||Object.values(WINE_REFERENCES).some(pin=>String(pin.id)===source.source_ref);
 const resolvedFood=wineRecord?{...referenceFood,foodCategory:'wine',foodNutrients:food.foodNutrients.filter(n=>n.nutrientId!==1018)}:referenceFood;
 const scaled=basis==='ml'?scaleNutrition(resolvedFood,ml,null,'ml'):scaleNutrition(resolvedFood,grams);
 // The reference's table alcohol cannot replace source-verified bottle metadata.
 if(wine&&ml!==null){const abv=wine.abvSource==='printed'?wine.printedAbv:wine.abvSource==='typical'?CHAMPAGNE_TYPICAL_ABV:null;if(abv!==null)scaled.micronutrients.push({nutrientId:1018,nutrientName:'Alcohol, ethyl',unitName:'G',value:ml*abv/100*0.789,basis:'portion'});}
 const nutrition=storedResolved(scaled,food,{...resolution,source:'copied'});
 const portion_text=ml===null?item.portion_text:`${ml} ml`;
 // Never call the legacy grams-as-ml fallback: item intake requires actual volume.
 const intake=ml===null?[]:drinksFromItems([{id:source.id,name:item.name,portion_grams:null,portion_text,food_category:scaled.foodCategory,micronutrients:scaled.micronutrients as Parameters<typeof drinksFromItems>[0][number]['micronutrients']}]);
 return{item:{...item,portion_grams:grams,portion_text,nutrition},intake};
}
export async function trustedSavedSheet(admin:SupabaseClient,input:DrinkInput,signal?:AbortSignal){
 // Use the existing pinned drink/tea policy, never preview or saved amounts.
 return resolveDrinkFacts(admin,input,signal);
}
