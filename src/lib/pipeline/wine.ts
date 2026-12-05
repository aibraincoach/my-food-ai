import{recordMetadata}from'@/lib/fdc/record-metadata';
import type{SupabaseClient}from'@supabase/supabase-js';
import{getFoodById}from'@/lib/fdc/client';
import{scaleNutrition}from'@/lib/fdc/nutrients';
import{gramsFromDeclaredPortion}from'@/lib/nutrition/units';
import{selectedResolution}from'@/lib/nutrition/resolution';
import{CHAMPAGNE_TYPICAL_ABV,wineStyle,wineName,wineVolume,wineMetadata,type WineLabel,type WineColour}from'@/lib/intake/wine-label';
// Reviewed full-record portion pairs; source captures checked 2026-12-01.
export const WINE_REFERENCES={
 red:{id:173190,name:'Alcoholic beverage, wine, table, red',grams:29.4,description:'undetermined: fl oz'},
 white:{id:174837,name:'Alcoholic beverage, wine, table, white',grams:29.4,description:'undetermined: fl oz'},
 rose:{id:171908,name:'Alcoholic beverages, wine, rose',grams:30.3,description:'undetermined: fl oz'},
 sparkling:{id:2710687,name:'Wine, sparkling',grams:30,description:'1 fl oz'},
}as const;
export async function resolveWineNutrition(admin:SupabaseClient,label:WineLabel,caption:string|null,signal:AbortSignal){
 const name=wineName(label),metadata=wineMetadata(label),ml=wineVolume(caption);
 const colour=wineStyle(label.grape_or_style)?.colour??label.printed_colour;
 const appName=metadata.labelReadable?null:{key:'wineLabelUnreadable' as const};
 const unknown=(detail:string)=>({metadata:recordMetadata(null,null),name,grams:null,portionText:`${ml} ml`,resolution:null,scaled:scaleNutrition(null,null,{code:appName?'wine_label_unreadable':'no_match',detail:appName?'':detail,foodCategory:'wine'})});
 if(!colour)return unknown('Wine colour could not be read; nutrition is unavailable.');
 const pin=WINE_REFERENCES[colour as WineColour];
 const food=await getFoodById(admin,pin.id,signal,{requireDeclaredPortions:true});
 const portion=food.declaredPortions?.find(p=>p.unit==='fl oz'&&p.amount===1&&p.gramWeight===pin.grams&&p.description===pin.description);
 if(food.description!==pin.name||!portion)return unknown('The wine reference or declared portion is unavailable.');
 const quantity=gramsFromDeclaredPortion(ml,'ml',[portion]);
 if(!quantity)return unknown('The wine reference has no declared volume portion.');
 // A colour reference estimates calories/macros, never the bottle's alcohol.
 const nutrients=food.foodNutrients.filter(n=>n.nutrientId!==1018);
 const scaled=scaleNutrition({...food,foodCategory:'wine',foodNutrients:nutrients,approximation:{kind:'closest',basis:pin.name}},quantity.grams);
 const abv=metadata.abvSource==='printed'?metadata.printedAbv:metadata.abvSource==='typical'?CHAMPAGNE_TYPICAL_ABV:null;
 if(abv!==null)scaled.micronutrients.push({nutrientId:1018,nutrientName:'Alcohol, ethyl',unitName:'G',value:ml*abv/100*0.789,basis:'portion'});
 const resolution=selectedResolution(name,String(pin.id))!;
 return{metadata:recordMetadata(food,scaled.sourceRef),name,grams:quantity.grams,portionText:`${ml} ml`,scaled,resolution:{...resolution,wine:metadata,...(appName?{displayName:appName}:{})}};
}
