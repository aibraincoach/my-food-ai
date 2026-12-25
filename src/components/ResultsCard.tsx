import {CREDIT_KEYS,type TableSource} from '@/lib/foods/refs';
import type {NutritionTranslator} from '@/i18n/nutrition';
import type {CardTranslator} from '@/i18n/card';
import type {Locale} from '@/i18n/locales';
import {DrinkPicture} from './DrinkPicture';
import {drinkGlyph,waterCups} from '@/lib/intake/drink-glyph';
import type { DrinkCardData } from '@/lib/intake/hydration';
import type { CardData } from '@/lib/pipeline/card-data';
import type { CSSProperties } from 'react';
import { formatCalories, formatNutrition } from '@/lib/nutrition/totals';
import { tokens } from '@/lib/theme/tokens';

export type ResultsCardProps = {
  locale: Locale;
  t: CardTranslator;
  tn: NutritionTranslator;
  data?: CardData;
  trace?:CardData['trace'];
  traceOnly?:CardData['traceOnly'];
  credits?:TableSource[];
  // Kept for story totals and existing callers while they adopt CardData.
  drink?: DrinkCardData | null;
  gap?: string;
  time?: string;
  calories?: number | null;
  protein?: number | null;
  carbs?: number | null;
  fat?: number | null;
  items?: CardData["items"];
  size?: number;
  fontFamily?: string;
  // Shared card pictures carry the app name at the bottom; live cards stay unlabelled.
  brand?: string;
  // Shared card pictures show only the biggest items by calories, then a count of the rest.
  itemLimit?: number;
  // Live slide arrows need space; stored card images keep the original layout.
  gutter?: number;
};

export const ARROW_GUTTER = 24;
// oklch(0.62 0.15 25) as sRGB hex: Satori cannot parse oklch().
const BRAND_ACCENT = '#d15c56';
const glyphMessage = {coffee:'glyphCoffee',water:'glyphWater',cocktail:'glyphCocktail',wine:'glyphWine',beer:'glyphBeer',tumbler:'glyphTumbler'} as const;

/** The exact same flex layout renders in the browser and next/og (Satori). */
export function ResultsCard({ locale, t, tn, data, trace, traceOnly, credits, drink, gap = "", time, calories = null, protein = null, carbs = null, fat = null, items = [], size = tokens.spacing.phone, fontFamily, brand, itemLimit, gutter = 0 }: ResultsCardProps) {
  const card: CardData = data ?? {
    kind: drink ? 'drink' : 'meal', amountMl: drink?.ml, caffeineMg: drink?.caffeineMg, ...(drink?.caffeineUnknown?{caffeineUnknown:true as const}:{}),
    drinkLine: drink ? `${drink.label}${drink.caffeineUnknown?` · ${t('caffeineUnavailable')}`:drink.caffeineMg ? ` · ${t('caffeineDetail',{amount:formatNutrition(drink.caffeineMg,tn,locale)})} · ${formatCalories(calories,tn,locale)} kcal` : ''}` : undefined,
    hydration: drink ? { totalMl: drink.totalMl, drinksMl: drink.drinksMl, foodMl: drink.foodMl, caffeineMg: drink.dayCaffeineMg ?? drink.caffeineMg, ...((drink.dayCaffeineUnknown||drink.caffeineUnknown)?{caffeineUnknown:true as const}:{}) } : undefined,
    ...(trace?{trace}:{}),...(traceOnly?{traceOnly}:{}),...(credits?.length?{credits}:{}),
    kcal: calories, macros: { protein, carbs, fat }, items, gap,
  };
  const isDrink = card.kind === 'drink';
  const glyph=card.glyph??drinkGlyph(drink?.label??'',((card.caffeineMg??0)>0||card.caffeineUnknown)?'caffeine':'water');
  const cups=glyph==='water'?waterCups(card.amountMl??0):1;
  const dayPictures=(card.dayDrinks??[]).flatMap(row=>Array.from({length:row.glyph==='water'?waterCups(row.ml):1},()=>row.glyph));
  const scale = size / tokens.spacing.phone;
  const text = (name: keyof typeof tokens.typography): CSSProperties => {
    const type = tokens.typography[name];
    return { fontSize: type.size * scale, fontWeight: type.weight, letterSpacing: type.tracking * scale, lineHeight: type.leading };
  };
  const macro = (value: number | null | undefined, word: string, key:'protein_g'|'carbs_g'|'fat_g') => <div key={word} style={{ display: 'flex', flexShrink: 0, whiteSpace: 'nowrap', gap: tokens.spacing.grid * scale }}>
    <span style={{ fontWeight: tokens.card.emphasisWeight }}>{card.traceOnly?.includes(key)?tn('trace'):`${formatNutrition(value,tn,locale)} g`}</span><span style={{ color: tokens.colors.muted }}>{word}</span>
  </div>;
  const allItems = card.items ?? [];
  const moreCount = itemLimit != null && itemLimit > 0 && allItems.length > itemLimit ? allItems.length - itemLimit : 0;
  const shownItems = moreCount > 0
    ? allItems.map((item, index) => ({item, index}))
      .sort((a, b) => (b.item.calories ?? 0) - (a.item.calories ?? 0) || a.index - b.index)
      .slice(0, itemLimit).map(({item}) => item)
    : allItems;
  const split = (value: number, word: string) => {
    return <div key={word} style={{ display: 'flex', alignItems: 'baseline', gap: 2 * scale, flexShrink: 0 }}>
      <span style={{ color: tokens.colors.text, fontWeight: tokens.card.emphasisWeight, whiteSpace: 'nowrap' }}>{Math.round(value).toLocaleString(locale)}{word === t('caffeine') ? ' mg' : ' ml'}</span>
      <span style={{ whiteSpace: 'nowrap' }}>{word}</span>
    </div>;
  };
  return <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', width: size, height: size, padding: tokens.spacing['card-padding'] * scale, ...(gutter ? { paddingLeft: tokens.spacing['card-padding'] * scale + gutter, paddingRight: tokens.spacing['card-padding'] * scale + gutter } : {}), boxSizing: 'border-box', background: tokens.colors.card, color: tokens.colors.text, fontFamily }}>
    <div style={{ display: 'flex', ...text('meta'), color: tokens.colors.muted, letterSpacing: tokens.card.labelTracking * scale, textTransform: 'uppercase' }}>{isDrink ? t('drank') : t('consumed')}{time ? ` · ${time}` : ''}</div>
    {isDrink?<div style={{display:'flex',alignItems:'center',gap:12*scale}}>
      <div style={{display:'flex',flexWrap:'wrap',maxWidth:150*scale}}>{Array.from({length:cups},(_,index)=><DrinkPicture key={index} glyph={glyph} label={t(glyphMessage[glyph])} size={tokens.typography['display-card'].size*scale}/>)}</div>
      <div style={{display:'flex',flex:1,flexDirection:'column',gap:6*scale}}>
        <div style={{display:'flex',...text('body')}}>{card.drinkLabel??drink?.label??card.drinkLine??t('drink')}</div>
        <div style={{display:'flex',...text('detail'),color:tokens.colors.muted}}>{card.drinkDetail??(card.caffeineUnknown?t('caffeineUnavailable'):`${formatNutrition(card.amountMl??0,tn,locale)} ml`)}</div>
      </div>
    </div>:<div style={{display:'flex',flexDirection:'column',gap:4*scale}}>
      <div style={{display:'flex',...text('display-card')}}>{card.traceOnly?.includes('calories')?tn('trace'):card.kcal===null?t('unavailable'):formatCalories(card.kcal,tn,locale)}</div>
      <div style={{display:'flex',...text('body'),fontWeight:400,color:tokens.colors.muted}}>kcal</div>
    </div>}
    {isDrink ? <div style={{ display: 'flex', flexDirection: 'column', borderTop: `1px solid ${tokens.colors.line}`, paddingTop: 16 * scale, gap: 10 * scale }}>
      <div style={{display:'flex',...text('detail')}}>{t('today')}</div>
      <div style={{display:'flex',flexWrap:'wrap',gap:3*scale}}>{dayPictures.map((picture,index)=><DrinkPicture key={index} glyph={picture} label={t(glyphMessage[picture])} size={Math.min(22,280/Math.max(1,dayPictures.length))*scale}/>)}</div>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 * scale }}>
        <span style={text('day-macro')}>{Math.round(card.hydration?.totalMl ?? 0).toLocaleString(locale)} ml</span>
        <span style={{ ...text('detail'), color: tokens.colors.muted }}>{t('consumedToday')}</span>
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 24 * scale, ...text('detail'), color: tokens.colors.muted }}>
        {split(card.hydration?.drinksMl ?? 0, t('fromDrinks'))}
        {split(card.hydration?.foodMl ?? 0, t('fromFood'))}
        {card.hydration?.caffeineUnknown?<span>{t('caffeineUnavailable')}</span>:(card.caffeineMg ?? 0) > 0 ? split(card.hydration?.caffeineMg ?? 0, t('caffeine')) : null}
      </div>
    </div> : <div style={{ display: 'flex', flexDirection: 'column', gap: 16 * scale }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', rowGap: tokens.spacing.grid * scale, columnGap: tokens.spacing['macro-gap'] * scale, ...text('body') }}>
        {macro(card.macros?.protein, t('protein'),'protein_g')}{macro(card.macros?.carbs, t('carbs'),'carbs_g')}{macro(card.macros?.fat, t('fat'),'fat_g')}
      </div>
      {card.gap ? <div style={{ display: 'flex', ...text('meta'), color: tokens.colors.muted }}>{card.gap}</div> : null}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 * scale, ...text('detail'), lineHeight: tokens.card.itemLeading, color: tokens.colors.muted }}>
        <div style={{ display: 'flex' }}>{shownItems.map(item => `${item.name}${item.grams === null ? (item.portionText ? ` ${item.portionText}` : '') : ` ${Math.round(item.grams)} g`}`).join(' · ')}</div>
        {moreCount > 0 ? <div style={{ display: 'flex' }}>{t('moreItems', {count: moreCount})}</div> : null}
        {card.mealDrinkLine ? <div style={{ display: 'flex' }}>{card.mealDrinkLine}</div> : null}
        {card.waterLine ? <div style={{ display: 'flex' }}>{card.waterLine}</div> : null}
        {card.footer ? <div style={{ display: 'flex' }}>{card.footer}</div> : null}
      </div>
    </div>}
      {card.trace&&Object.keys(card.trace).some(key=>!card.traceOnly?.includes(key as import('@/lib/nutrition/totals').NutrientKey))?<div style={{display:'flex',...text('meta'),color:tokens.colors.muted}}>{tn('includesTraceAmounts')}</div>:null}
      {card.credits?.map(source=><div key={source} style={{display:'flex',...text('meta'),color:tokens.colors.muted}}><span>{t.rich(CREDIT_KEYS[source],{table:chunks=><span>{chunks}</span>,license:chunks=><span>{chunks}</span>})}</span></div>)}
      {brand?<div style={{display:'flex',alignItems:'center',gap:8*scale,borderTop:`1px solid ${tokens.colors.line}`,paddingTop:12*scale}}>
        <span style={{width:18*scale,height:18*scale,borderRadius:tokens.radii.circle,background:BRAND_ACCENT}}/>
        <span style={{fontSize:13*scale,fontWeight:600,letterSpacing:0.2*scale}}>{brand}</span>
      </div>:null}
  </div>;
}
