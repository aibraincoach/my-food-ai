import {formatCalories, sumNutrition, type NutritionTotals} from '@/lib/nutrition/totals';
import type {NutritionTranslator} from '@/i18n/nutrition';
import type {Locale} from '@/i18n/locales';
import {formatNumber} from '@/i18n/format';
import type {FeedItem} from '@/lib/posts/feed';

export type GroupCardMeta = {
  eatenAtMin: string;
  eatenAtMax: string;
  photoCount: number;
  kcal: number;
};

export function groupCardMetaFromMembers(
  members: {eaten_at: string}[],
  photoCount: number,
  items: FeedItem[],
): GroupCardMeta | null {
  if (members.length < 2 || photoCount < 2) return null;
  const times = members.map(m => m.eaten_at).sort((a, b) => a.localeCompare(b));
  return {
    eatenAtMin: times[0],
    eatenAtMax: times[times.length - 1],
    photoCount,
    kcal: Math.round(sumNutrition(items).calories),
  };
}

/** Round 106 §5: "12:10–13:08 · 24 photos · 2,715 kcal" in the viewer zone. */
export function formatGroupCardMetaLine(
  meta: GroupCardMeta,
  locale: Locale,
  zone: string,
  t: (key: string, values?: Record<string, string | number>) => string,
  formatTime: (value: string, zone: string) => string,
): string {
  const start = formatTime(meta.eatenAtMin, zone);
  const end = formatTime(meta.eatenAtMax, zone);
  const range = start === end ? start : `${start}–${end}`;
  const kcal = formatNumber(locale, meta.kcal, {useGrouping: true});
  return t('groupedCardMeta', {timeRange: range, count: meta.photoCount, kcal});
}

export function formatMealFromTime(value: string, locale: Locale, zone: string, formatTime: (value: string, zone: string) => string): string {
  return formatTime(value, zone);
}

export function formatDayTotalLine(
  locale: Locale,
  total: NutritionTotals,
  tn: NutritionTranslator,
  t: (key: string, values?: Record<string, string | number>) => string,
): string {
  const kcal = formatCalories(total.calories, tn, locale);
  return t('dayTotalStays', {total: `${kcal} kcal`});
}