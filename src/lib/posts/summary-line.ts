import {appNamedGaps,displayNamedGaps} from '@/lib/nutrition/gap-names';
import type {NutritionTranslator} from '@/i18n/nutrition';
import type {Locale} from '@/i18n/locales';
import {sumRecordedAlcohol} from '@/lib/intake/alcohol';
import { formatCalories, formatNutrition, sumNutrition, nutritionGaps, gapSentence } from '@/lib/nutrition/totals';
import type { FeedCardPost } from '@/lib/posts/feed';
import type { DrinkCardData } from '@/lib/intake/hydration';

/** Optional fields allow the independent record services to land in dependency order. */
export type PostPresentation = FeedCardPost & {
  handle?: string;
  avatar_media_id?: string | null;
  kind?: 'meal' | 'drink';
  foodWaterMl?: number;
  dayHydration?: { totalMl: number; drinksMl: number; foodMl: number; caffeineMg?: number; caffeineUnknown?:true };
  saved_meal_id?: string | null;
  count_text?: string | null;
  gtin?: string | null;
};
export function summaryLine(post: PostPresentation, t: NutritionTranslator, locale: Locale, drink: DrinkCardData | null | undefined = post.drink): string {
  const number=(value:number)=>Math.round(value).toLocaleString(locale);
  const drinks = post.itemDrinks ?? [];
  const drankMl = drinks.reduce((sum, row) => sum + (row.kind==='alcohol'?0:row.ml??0), 0);
  const caffeineMg = drinks.reduce((sum, row) => sum + row.caffeineMg, 0);
  const caffeineUnknown=drinks.some(row=>row.caffeineUnknown);
  const withCaffeine=(line:string,unknown=caffeineUnknown)=>note(unknown?`${line} · ${t('caffeineUnavailable')}`:line);
  const totals = sumNutrition(post.items);
  const energy=totals.traceOnly?.includes('calories')?t('trace'):formatCalories(totals.calories,t,locale);
  const macro=(key:'protein_g'|'carbs_g'|'fat_g')=>totals.traceOnly?.includes(key)?t('trace'):formatNutrition(totals[key],t,locale);
  const note=(text:string)=>totals.trace&&Object.keys(totals.trace).some(key=>!totals.traceOnly?.includes(key as import('@/lib/nutrition/totals').NutrientKey))?text+(locale==='ja'?'':' ')+t('includesTraceAmounts'):text;
  if (drinks.length && post.items.length && post.items.every(item => drinks.some(row => row.post_item_id === item.id))) {
    if(drinks.some(row=>row.kind==='alcohol')){
      // Feed items retain water only; hydration owns the consumed alcohol amount.
      const g=drink?.kind==='alcohol'?drink.alcoholG??null:sumRecordedAlcohol(drinks.filter(row=>row.kind==='alcohol').map(row=>row.alcoholG??null));
      return withCaffeine(t('summaryAlcohol',{known:g!==null&&Number.isFinite(g)?'yes':'no',grams:g===null?'':number(g),drinks:g===null?'':new Intl.NumberFormat(locale,{minimumFractionDigits:1,maximumFractionDigits:1,useGrouping:false}).format(g/14),calories:energy}));
    }
    return withCaffeine(t('summaryItemDrinks',{multiple:drinks.length>1?'yes':'no',count:number(drinks.length),ml:drinks.some(row=>row.kind!=='alcohol'&&row.ml===null)?t('unavailable'):number(drankMl),hasCaffeine:!caffeineUnknown&&caffeineMg>0?'yes':'no',caffeine:number(caffeineMg),calories:energy}));
  }
  if ((post.kind === 'drink' || drink) && (post.drinkSource ?? drink?.source ?? 'sheet') === 'sheet') {
    const hydration = post.dayHydration;
    const amount = drink?.ml;
    return withCaffeine(t('summarySheetDrink',{known:amount==null?'no':'yes',amount:number(amount??0),hasCaffeine:drink?.caffeineMg?'yes':'no',caffeine:number(drink?.caffeineMg??0),hasToday:hydration||drink?'yes':'no',today:number(hydration?.totalMl??drink?.totalMl??0),hasTodayCaffeine:!hydration?.caffeineUnknown&&!drink?.dayCaffeineUnknown&&drink?.caffeineMg&&(hydration?.caffeineMg??drink?.dayCaffeineMg??0)>0?'yes':'no',todayCaffeine:number(hydration?.caffeineMg??drink?.dayCaffeineMg??0)}),Boolean(hydration?.caffeineUnknown||drink?.dayCaffeineUnknown));
  }
  const leftovers=post.items.filter(item=>item.not_eaten_grams!=null);
  const gap=gapSentence(displayNamedGaps(appNamedGaps(nutritionGaps(totals),post.items),t),t,locale);
  return withCaffeine(t('summaryMeal',{hasCount:post.count_text?'yes':'no',count:post.count_text??'',calories:energy,hasDrink:drankMl>0||drinks.some(row=>row.kind!=='alcohol'&&row.ml===null)?'yes':'no',ml:drinks.some(row=>row.kind!=='alcohol'&&row.ml===null)?t('unavailable'):number(drankMl),hasCaffeine:!caffeineUnknown&&caffeineMg>0?'yes':'no',caffeine:number(caffeineMg),protein:macro('protein_g'),carbs:macro('carbs_g'),fat:macro('fat_g'),hasWater:(post.foodWaterMl??0)>=50?'yes':'no',water:number(post.foodWaterMl??0),hasGap:gap?'yes':'no',gap,hasLeftovers:leftovers.length?'yes':'no',leftovers:number(leftovers.reduce((sum,item)=>sum+(item.not_eaten_grams??0),0))}));
}
