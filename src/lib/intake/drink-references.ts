import {gramsFromDeclaredPortion,type DeclaredPortion} from '@/lib/nutrition/units';
// Existing full-record captures: fleet56 USDA171890/171891 and #1508 USDA174852.
// Each pin names its OWN portion, never a shared drink density.
export const DRINK_REFERENCES={
 coffee:{fdcId:171890,description:'Beverages, coffee, brewed, prepared with tap water',portion:{unit:'fl oz',amount:1,gramWeight:29.6,description:'undetermined: fl oz'},caffeinePer100g:40},
 espresso:{fdcId:171891,description:'Beverages, coffee, brewed, espresso, restaurant-prepared',portion:{unit:'fl oz',amount:1,gramWeight:29.6,description:'undetermined: fl oz'},caffeinePer100g:212},
 cola:{fdcId:174852,description:'Beverages, carbonated, cola, regular',portion:{unit:'fl oz',amount:1,gramWeight:30.7,description:'undetermined: fl oz'},caffeinePer100g:9},
} as const satisfies Record<string,{fdcId:number;description:string;portion:DeclaredPortion;caffeinePer100g:number}>;
export type PlainDrinkId=keyof typeof DRINK_REFERENCES;
export const isPlainDrinkId=(id:string):id is PlainDrinkId=>Object.hasOwn(DRINK_REFERENCES,id);
export function drinkReferenceCaffeine(id:PlainDrinkId,ml:number):number{
 const r=DRINK_REFERENCES[id],quantity=gramsFromDeclaredPortion(ml,'ml',[r.portion]);
 if(!quantity)throw Error('Drink reference has no declared volume portion.');
 return Math.round(r.caffeinePer100g*quantity.grams/100);
}
