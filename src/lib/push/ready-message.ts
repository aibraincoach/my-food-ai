import {createTranslator} from 'next-intl';
import english from '../../../messages/en.json';
import japanese from '../../../messages/ja.json';
import {formatEnergy, formatNutrient} from '../../i18n/format';
import type {Locale} from '../../i18n/locales';
import {onError, getMessageFallback} from '../../i18n/strict';
import type {MealTotals} from '../nutrition/totals';

// #1465: the finished-meal push names what was detected and its numbers
// (RT, Dec 18). Pure so it can be unit-tested without Supabase or web-push.
export type ReadyMessageTotals = Pick<MealTotals, 'calories' | 'protein_g' | 'missing' | 'traceOnly'>;
export type ReadyMessageInput = {
  locale: Locale;
  items: readonly {name: string}[];
  totals: ReadyMessageTotals;
  caption?: string | null;
};

export const READY_TITLE_MAX = 60;
export const READY_BODY_MAX = 45;

function truncate(value: string, max: number): string {
  const chars = [...value];
  if (chars.length <= max) return value;
  return chars.slice(0, max - 1).join('').replace(/[\s,、]+$/u, '') + '…';
}

export function buildReadyMessage({locale, items, totals, caption}: ReadyMessageInput): {title: string; body: string} {
  const messages = locale === 'ja' ? japanese.push : english.push;
  const t = createTranslator({locale, messages, onError, getMessageFallback});
  const names = items.map(item => item.name.trim()).filter(Boolean);
  const join = t('titleJoin');
  let title: string;
  if (names.length === 0) {
    const firstLine = (caption ?? '').split(/\r?\n/).map(line => line.trim()).find(Boolean) ?? '';
    title = firstLine || t('fallbackTitle');
  } else if (names.length <= 2) {
    title = names.join(join);
  } else {
    // Reserve room for the +N suffix so long food names can't clip the count.
    const suffix = ` ${t('more', {count: names.length - 2})}`;
    title = truncate(names.slice(0, 2).join(join), READY_TITLE_MAX - [...suffix].length) + suffix;
  }
  title = truncate(title, READY_TITLE_MAX);

  const traceOnly = totals.traceOnly ?? [];
  // A missing food outranks a trace-only item: a partly unknown sum must say
  // unavailable, never "trace" (sumNutrition can set both for a mixed meal).
  const calories = (totals.missing?.calories?.length ?? 0) > 0 ? t('caloriesUnavailable')
    : traceOnly.includes('calories') ? t('traceCalories')
    : totals.calories != null ? t('calories', {value: formatEnergy(locale, totals.calories)})
    : t('caloriesUnavailable');
  const protein = (totals.missing?.protein_g?.length ?? 0) > 0 ? t('proteinUnavailable')
    : traceOnly.includes('protein_g') ? t('traceProtein')
    : totals.protein_g != null ? t('protein', {value: formatNutrient(locale, totals.protein_g)})
    : t('proteinUnavailable');
  const body = truncate(`${calories}${t('separator')}${protein}`, READY_BODY_MAX);
  return {title, body};
}
