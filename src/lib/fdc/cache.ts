import type {FdcFood,FdcNutrient} from './client';
import {isDeclaredPortion} from '@/lib/nutrition/units';

// Each USDA nutrient repeats four property names. Tuples keep every consumed
// value, name and unit while avoiding those keys on every candidate.
type CachedNutrient=[number,string,string,number];
export type CachedFood=Omit<FdcFood,'foodNutrients'|'approximation'> & {nutrients:CachedNutrient[]};
export function encodeCacheFood(food:FdcFood):CachedFood {
 return {fdcId:food.fdcId,description:food.description,dataType:food.dataType,
  ...(food.additionalDescriptions!==undefined?{additionalDescriptions:food.additionalDescriptions}:{}),
  ...(food.foodCategory!==undefined?{foodCategory:food.foodCategory}:{}),
  ...(food.brandOwner!==undefined?{brandOwner:food.brandOwner}:{}),
  ...(food.brandName!==undefined?{brandName:food.brandName}:{}),
  ...(food.householdServingFullText!==undefined?{householdServingFullText:food.householdServingFullText}:{}),
  ...(food.servingSize!==undefined?{servingSize:food.servingSize}:{}),
  ...(food.servingSizeUnit!==undefined?{servingSizeUnit:food.servingSizeUnit}:{}),
  ...(food.portions!==undefined?{portions:food.portions}:{}),
  ...(food.declaredPortions!==undefined?{declaredPortions:food.declaredPortions}:{}),
  nutrients:food.foodNutrients.map(n=>[n.nutrientId,n.nutrientName,n.unitName,n.value])};
}
export function decodeCacheFood(value:unknown):FdcFood {
 const f=value as CachedFood|null;
 if(!f||!Number.isSafeInteger(f.fdcId)||f.fdcId<=0||typeof f.description!=='string'||typeof f.dataType!=='string'||!Array.isArray(f.nutrients))throw Error('Invalid USDA cache food');
 for(const key of['householdServingFullText']as const)if(f[key]!==undefined&&typeof f[key]!=='string')throw Error('Invalid USDA preparation metadata');
 if(f.declaredPortions!==undefined&&(!Array.isArray(f.declaredPortions)||!f.declaredPortions.every(isDeclaredPortion)))throw Error('Invalid declared USDA portion');
 const nutrients:FdcNutrient[]=f.nutrients.map(n=>{
  if(!Array.isArray(n)||n.length!==4||typeof n[0]!=='number'||typeof n[1]!=='string'||typeof n[2]!=='string'||typeof n[3]!=='number'||!Number.isFinite(n[3]))throw Error('Invalid USDA cache nutrient');
  return {nutrientId:n[0],nutrientName:n[1],unitName:n[2],value:n[3]};
 });
 // Project exactly the fields the live parsers return; never expose extra cache metadata.
 return {fdcId:f.fdcId,description:f.description,dataType:f.dataType,
  additionalDescriptions:f.additionalDescriptions,foodCategory:f.foodCategory,
  ...(f.householdServingFullText!==undefined?{householdServingFullText:f.householdServingFullText}:{}),
  servingSize:f.servingSize,servingSizeUnit:f.servingSizeUnit,
  ...(f.brandOwner!==undefined?{brandOwner:f.brandOwner}:{}),
  ...(typeof f.brandName==='string'?{brandName:f.brandName}:{}),
  ...(f.portions!==undefined?{portions:f.portions}:{}),
  ...(f.declaredPortions!==undefined?{declaredPortions:f.declaredPortions}:{}),foodNutrients:nutrients};
}
