import {tableCredits,type TableSource} from '@/lib/foods/refs';
import {appNamedGaps,displayNamedGaps} from '@/lib/nutrition/gap-names';
import {isAlcoholic,recordedAlcoholGrams,sumRecordedAlcohol} from '@/lib/intake/alcohol';
import {itemAppName,displayAppName,type AppName} from '@/lib/nutrition/app-name';
import {formatNumber} from '@/i18n/format';
import type {NutritionTranslator} from '@/i18n/nutrition';
import type {CardTranslator} from '@/i18n/card';
import type {Locale} from '@/i18n/locales';
import {drinkGlyph,type DrinkGlyph} from '@/lib/intake/drink-glyph';
import type { DrinkCardData, HydrationRecord } from "@/lib/intake/hydration";
import { formatCalories, formatNutrition, sumNutrition, toNumber, nutritionGaps, gapSentence, type Numeric, type NutritionLike, type StoredNutrient, type NutritionGap, type MealTotals } from "@/lib/nutrition/totals";

export type CardTranslators={t:CardTranslator;tn:NutritionTranslator};

export type CardItem = NutritionLike & { source_ref?:string|null;resolution?:unknown;appName?:AppName|null; id?:string; name: string; portion_grams: Numeric; portion_text?: string | null; micronutrients?: StoredNutrient[]; not_eaten_grams?:number|null;not_eaten_count_text?:string|null;not_eaten_calories?:number|null;supersedes?:string|null };
export interface CardWording {
 alcoholic:boolean; alcoholG:number|null; glyph:DrinkGlyph;drinkNames?:{name:string;appName?:AppName}[];
 drink?:Pick<DrinkCardData,'label'|'caffeineMg'|'source'|'caffeineUnknown'|'fluidUnknown'>;
 foodWaterMl:number;
 itemDrinks:{ml:number|null;label:string;appName?:AppName;caffeineMg:number;caffeineUnknown?:true}[];
 gaps:(NutritionGap&{appName?:AppName})[];
 reasons:{name:string;sourceRef:unknown;appName?:AppName}[];
 leftovers?:{texts:string[];calories:number|null};
}
export interface CardData {
  /** Request-time presentation inputs; no English string parsing on a locale switch. */
  wording?:CardWording;
  kind: "meal" | "drink";
  glyph?:DrinkGlyph;
  drinkLabel?:string;
  drinkDetail?:string;
  dayDrinks?:{glyph:DrinkGlyph;ml:number}[];
  /** An instant, formatted in the viewing device's zone by the live wrapper. */
  time?: string;
  amountMl?: number;
  drinkLine?: string;
  caffeineMg?: number;
  caffeineUnknown?:true;
  hydration?: HydrationRecord;
  trace?: MealTotals['trace'];
  traceOnly?: MealTotals['traceOnly'];
  credits?: TableSource[];
  kcal?: number | null;
  macros?: { protein: number | null; carbs: number | null; fat: number | null };
  items?: { name: string;appName?:AppName; grams: number | null; portionText?: string; calories?: number | null }[];
  gap?: string;
  waterLine?: string;
  mealDrinkLine?: string;
  footer?: string;
}
export interface CardSource {
  dayDrinks?:{glyph:DrinkGlyph;ml:number}[];
  items: CardItem[];
  eaten_at?: string;
  eatenAt?: string;
  drink?: DrinkCardData | null;
  kind?: "meal" | "drink";
  foodWaterMl?: number;
  itemDrinks?: import("@/lib/intake/hydration").ItemDrinkRecord[];
  dayHydration?: HydrationRecord;
  footer?: string;
}

/** All live cards and stored PNGs use this one presentation data builder. */
export function cardDataFromRow(source: CardSource, locale:Locale, translators:CardTranslators, options:{itemCalories?:boolean}={}): CardData {
  const totals = sumNutrition(source.items);
  const drink = source.drink;
  const hydration = source.dayHydration ?? (drink ? { totalMl: drink.totalMl, drinksMl: drink.drinksMl, foodMl: drink.foodMl, caffeineMg: drink.dayCaffeineMg ?? drink.caffeineMg, ...((drink.dayCaffeineUnknown||drink.caffeineUnknown)?{caffeineUnknown:true as const}:{}) } : undefined);
  const alcoholic=drink?.kind==='alcohol'||Boolean(source.itemDrinks?.some(row=>row.kind==='alcohol'))||source.items.some(isAlcoholic);
  const linkedAlcohol=source.itemDrinks?.filter(row=>row.kind==='alcohol');
  const alcoholG=drink?.kind==='alcohol'?(drink.alcoholG??null):linkedAlcohol?.length?sumRecordedAlcohol(linkedAlcohol.map(row=>row.alcoholG??null)):sumRecordedAlcohol(source.items.map(recordedAlcoholGrams));
  const label=drink?.label??source.items.map(item=>item.name).join(' · ');
  const drinkNames=label===source.items.map(item=>item.name).join(' · ')?source.items.map(item=>({name:item.name,...(itemAppName(item)?{appName:itemAppName(item)!}:{})})):undefined;
  const glyph=drinkGlyph(label,alcoholic?'alcohol':((drink?.caffeineMg??0)>0||drink?.caffeineUnknown)?'caffeine':'water');
  const omitted=source.items.filter(item=>item.not_eaten_grams!=null);
  const remainderCalories=omitted.map(item=>item.not_eaten_calories??null);
  const credits=tableCredits(source.items);
  const card:CardData={
    glyph,drinkLabel:label,dayDrinks:drink?.dayDrinks??source.dayDrinks,
    kind: drink || source.kind === "drink" || (source.items.length>0&&source.items.every(item=>item.id&&source.itemDrinks?.some(row=>row.post_item_id===item.id))) ? "drink" : "meal",
    time:source.eaten_at??source.eatenAt,amountMl:drink?.ml,caffeineMg:drink?.caffeineMg,...(drink?.caffeineUnknown?{caffeineUnknown:true as const}:{}),hydration,
    ...(totals.trace?{trace:totals.trace}:{}),...(totals.traceOnly?{traceOnly:totals.traceOnly}:{}),
    ...(credits.length?{credits}:{}),
    kcal:totals.calories,macros:{protein:totals.protein_g,carbs:totals.carbs_g,fat:totals.fat_g},
    items:source.items.map(item=>({name:item.name,...(itemAppName(item)?{appName:itemAppName(item)!}:{}),grams:item.portion_grams==null?null:toNumber(item.portion_grams),...(options.itemCalories&&item.calories!=null?{calories:toNumber(item.calories)}:{}),...(item.portion_grams==null&&/^\d+(?:\.\d+)? ml$/i.test(item.portion_text??'')?{portionText:item.portion_text!}:{})})),
    footer:source.footer,
    wording:{
      alcoholic,alcoholG,glyph,...(drinkNames?{drinkNames}:{}),drink:drink?{label:drink.label,caffeineMg:drink.caffeineMg,source:drink.source,...(drink.fluidUnknown?{fluidUnknown:true as const}:{}),...(drink.caffeineUnknown?{caffeineUnknown:true as const}:{})}:undefined,
      foodWaterMl:source.foodWaterMl??0,itemDrinks:(source.itemDrinks??[]).map(row=>({ml:row.ml,label:row.label,...(itemAppName(source.items.find(item=>Boolean(row.post_item_id)&&item.id===row.post_item_id)??{name:row.label})?{appName:itemAppName(source.items.find(item=>Boolean(row.post_item_id)&&item.id===row.post_item_id)??{name:row.label})!}:{}),caffeineMg:row.caffeineMg,...(row.caffeineUnknown?{caffeineUnknown:true as const}:{})})),
      gaps:appNamedGaps(nutritionGaps(totals),source.items),reasons:source.items.map(item=>{const appName=itemAppName(item);return{name:item.name,sourceRef:item.source_ref,...(appName?{appName}:{})};}),
      leftovers:source.footer===undefined&&omitted.length?{texts:omitted.map(item=>item.not_eaten_count_text??`${Math.round(item.not_eaten_grams!)} g`),calories:remainderCalories.some(value=>value===null)?null:remainderCalories.reduce<number>((sum,value)=>sum+(value??0),0)}:undefined,
    },
  };
  return localizeCardData(card,locale,translators);
}

/** The one formatter for initial card building and reader-language changes. */
export function localizeCardData(card:CardData,locale:Locale,{t,tn}:CardTranslators):CardData {
 const words=card.wording;
 if(!words){if(locale==='en')return card;throw new Error('Card presentation inputs are unavailable for this language.');}
 const drink=words.drink;
 const kcal=card.traceOnly?.includes('calories')?tn('trace'):card.kcal==null?t('unavailable'):formatCalories(card.kcal,tn,locale);
 const caffeineTotal=words.itemDrinks.reduce((sum,row)=>sum+row.caffeineMg,0);
 return {...card,
   items:card.items?.map(item=>({...item,name:displayAppName(item.appName,item.name,tn)})),
   drinkLabel:words.drinkNames?.map(item=>displayAppName(item.appName,item.name,tn)).join(' · ')??card.drinkLabel,
   drinkDetail:words.alcoholic?(words.alcoholG!==null&&Number.isFinite(words.alcoholG)?t('alcoholDetail',{grams:formatNutrition(words.alcoholG,tn,locale),drinks:(words.alcoholG/14).toFixed(1)}):t('alcoholUnavailable')):card.caffeineUnknown?t('caffeineUnavailable'):words.glyph==='coffee'?t('caffeineDetail',{amount:formatNutrition(card.caffeineMg??0,tn,locale)}):drink?.fluidUnknown?t('unavailable'):`${formatNutrition(card.amountMl??0,tn,locale)} ml`,
   drinkLine:drink?`${words.drinkNames?.map(item=>displayAppName(item.appName,item.name,tn)).join(' · ')??drink.label}${drink.caffeineUnknown?` · ${t('caffeineUnavailable')} · ${kcal} kcal`:drink.caffeineMg?` · ${t('caffeineDetail',{amount:formatNutrition(drink.caffeineMg,tn,locale)})} · ${kcal} kcal`:drink.source==='item'?` · ${kcal} kcal`:''}`:undefined,
   gap:gapSentence(displayNamedGaps(words.gaps,tn),tn,locale,words.reasons.map(reason=>({...reason,name:displayAppName(reason.appName,reason.name,tn)})),false),
   waterLine:words.foodWaterMl>=50&&card.hydration?t('waterLine',{meal:formatNumber(locale,Math.round(words.foodWaterMl)),day:formatNumber(locale,card.hydration.totalMl)}):undefined,
   mealDrinkLine:!drink&&words.itemDrinks.length?t('mealDrinks',{drinks:words.itemDrinks.map(row=>`${row.ml===null?'':formatNumber(locale,Math.round(row.ml))+' ml '}${displayAppName(row.appName,row.label,tn)}`).join(' · ')})+(words.itemDrinks.some(row=>row.caffeineUnknown)?` · ${t('caffeineUnavailable')}`:caffeineTotal>0?t('caffeineSuffix',{amount:Math.round(caffeineTotal)}):''):undefined,
   footer:words.leftovers?t('leftovers',{amounts:words.leftovers.texts.join(', '),calories:words.leftovers.calories===null?t('unavailable'):formatCalories(words.leftovers.calories,tn,locale)}):card.footer,
 };
}

export const buildCardData = cardDataFromRow;
