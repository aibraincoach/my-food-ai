"use client";
import {useLocale, useTranslations} from 'next-intl';
import {formatDate, formatNumber} from '@/i18n/format';
import type {Locale} from '@/i18n/locales';
import {Icon} from '@/components/ui/Icon';
import {sortMedEntries, type MedEntry, type MedUnit} from '@/lib/meds/meds';

export type UnitKey = 'unitMg' | 'unitMcg' | 'unitG' | 'unitIU' | 'unitMl' | 'unitTablet' | 'unitCapsule' | 'unitDose';
const UNIT_KEY: Record<MedUnit, UnitKey> = {
  mg: 'unitMg', mcg: 'unitMcg', g: 'unitG', IU: 'unitIU', mL: 'unitMl',
  tablet: 'unitTablet', capsule: 'unitCapsule', dose: 'unitDose',
};

export function medUnitText(t: (key: UnitKey) => string, unit: MedUnit): string {
  return t(UNIT_KEY[unit] ?? 'unitMg');
}

/** The open day's plain rows, under the meals, by time. No photo, no kcal, no analysis. */
export default function MedEntries({entries, zone, empty = true, tone = 'light'}: {entries: readonly MedEntry[]; zone: string; empty?: boolean; tone?: 'light'|'dark'}) {
  const t = useTranslations('meds'), locale = useLocale() as Locale;
  const rows = sortMedEntries(entries);
  const open = () => window.dispatchEvent(new CustomEvent('open-entry', {detail: {entry: 'meds'}}));
  const edit = (entry: MedEntry) => window.dispatchEvent(new CustomEvent('edit-meds-entry', {detail: {entry}}));
  const dark = tone === 'dark';
  return <section data-meds-section aria-label={t('sectionTitle')} className="flex flex-col gap-2">
    <h3 className={`text-detail font-semibold ${dark ? 'text-faint' : 'text-muted'}`}>{t('sectionTitle')}</h3>
    {rows.length === 0 ? (empty ? <div data-meds-empty className={`flex items-center justify-between gap-3 rounded-card border px-4 py-3 ${dark ? 'border-faint/40' : 'border-line bg-white'}`}>
      <p className={`text-detail ${dark ? 'text-faint' : 'text-muted'}`}>{t('empty')}</p>
      <button type="button" onClick={open} className={`min-h-tap shrink-0 text-detail font-semibold ${dark ? 'text-surface' : 'text-text'}`}>{t('add')}</button>
    </div> : null) : rows.map(entry => <button key={entry.id} type="button" data-med-row={entry.id} onClick={() => edit(entry)}
      aria-label={t('editLabel', {name: entry.name})}
      className="flex min-h-tap w-full items-center gap-3 text-left text-detail">
      <span className="flex size-9 shrink-0 items-center justify-center rounded-thumb bg-card text-text" aria-hidden="true"><Icon name="entry-meds" size={18}/></span>
      <span className={`min-w-0 flex-1 truncate text-body ${dark ? 'text-surface' : 'text-text'}`}>{entry.name}</span>
      <span className={`shrink-0 tabular-nums ${dark ? 'text-faint' : 'text-muted'}`}>{formatNumber(locale, entry.amount, {maximumFractionDigits: 6})} {medUnitText(t, entry.unit)}</span>
      <span className={`shrink-0 tabular-nums text-meta ${dark ? 'text-faint' : 'text-muted'}`}>{formatDate(locale, new Date(entry.takenAt), zone, {hour: 'numeric', minute: '2-digit'})}</span>
    </button>)}
  </section>;
}
