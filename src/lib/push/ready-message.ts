import {createTranslator} from 'next-intl';
import english from '../../../messages/en.json';
import japanese from '../../../messages/ja.json';
import {formatEnergy, formatNutrient} from '../../i18n/format';
import type {Locale} from '../../i18n/locales';
import {onError, getMessageFallback} from '../../i18n/strict';
import type {MealTotals} from '../nutrition/totals';

// #1465 / #1921 (Round 107 §7, Option A): the finished-meal push leads with the
// food(s) and puts calories and protein on the same first line.
export type ReadyMessageTotals = Pick<MealTotals, 'calories' | 'protein_g' | 'missing' | 'traceOnly'>;
export type ReadyMessageInput = {
  locale: Locale;
  items: readonly {name: string}[];
  totals: ReadyMessageTotals;
  caption?: string | null;
};

export const READY_TITLE_MAX = 60;
// #1921: the body carries the full food list only when the title shortened it
// (+N or …). 120 chars fits a typical 10-food list at about 12 chars a name;
// longer lists are cut with an ellipsis.
export const READY_BODY_MAX = 120;

function truncate(value: string, max: number): string {
  const chars = [...value];
  if (chars.length <= max) return value;
  return chars.slice(0, max - 1).join('').replace(/[\s,、]+$/u, '') + '…';
}
function length(value: string): number { return [...value].length; }

export function buildReadyMessage({locale, items, totals, caption}: ReadyMessageInput): {title: string; body: string} {
  const messages = locale === 'ja' ? japanese.push : english.push;
  const t = createTranslator({locale, messages, onError, getMessageFallback});
  const names = items.map(item => item.name.trim()).filter(Boolean);
  const join = t('titleJoin');
  const sep = t('separator');

  const traceOnly = totals.traceOnly ?? [];
  // A missing food outranks a trace-only item: a partly unknown sum must say
  // unavailable, never "trace" (sumNutrition can set both for a mixed meal).
  const caloriesMissing = (totals.missing?.calories?.length ?? 0) > 0 || (totals.calories == null && !traceOnly.includes('calories'));
  const proteinMissing = (totals.missing?.protein_g?.length ?? 0) > 0 || (totals.protein_g == null && !traceOnly.includes('protein_g'));
  const calories = (totals.missing?.calories?.length ?? 0) > 0 ? t('caloriesUnavailable')
    : traceOnly.includes('calories') ? t('traceCalories')
    : totals.calories != null ? t('calories', {value: formatEnergy(locale, totals.calories)})
    : t('caloriesUnavailable');
  const protein = (totals.missing?.protein_g?.length ?? 0) > 0 ? t('proteinUnavailable')
    : traceOnly.includes('protein_g') ? t('traceProtein')
    : totals.protein_g != null ? t('protein', {value: formatNutrient(locale, totals.protein_g)})
    : t('proteinUnavailable');
  // Both numbers missing: one short phrase instead of two "unavailable" parts.
  const numbers = caloriesMissing && proteinMissing ? t('numbersUnavailable') : `${calories}${sep}${protein}`;
  const budget = READY_TITLE_MAX - length(numbers) - length(sep);

  // Foods part: full form first, then the first name plus "+N", then that name
  // cut with "…". The numbers part is never cut.
  const fullFoods = names.length === 0
    ? ((caption ?? '').split(/\r?\n/).map(line => line.trim()).find(Boolean) ?? t('fallbackTitle'))
    : names.length <= 2
      ? names.join(join)
      : `${names.slice(0, 2).join(join)} ${t('more', {count: names.length - 2})}`;
  const extra = names.length > 1 ? ` ${t('more', {count: names.length - 1})}` : '';
  const candidates: {foods: string; shortened: boolean}[] = [
    {foods: fullFoods, shortened: names.length >= 3},
    ...(names.length >= 2 ? [{foods: `${names[0]}${extra}`, shortened: true}] : []),
    {foods: names.length >= 1 ? truncate(names[0], Math.max(1, budget - length(extra))) + extra : truncate(fullFoods, Math.max(1, budget)), shortened: true},
  ];
  const chosen = candidates.find(candidate => length(candidate.foods) + length(sep) + length(numbers) <= READY_TITLE_MAX) ?? candidates.at(-1)!;
  const title = `${chosen.foods}${sep}${numbers}`;
  const body = chosen.shortened && names.length ? truncate(names.join(join), READY_BODY_MAX) : '';
  return {title, body};
}
