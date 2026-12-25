"use client";
import {fetchAs} from '@/lib/auth/fetch-as';
import {storedSessionOwner} from '@/lib/auth/stored-session-owner';
import {useTranslations} from 'next-intl';
import {useRef, useEffect, useState} from 'react';
import {createPortal} from 'react-dom';
import {Sheet} from '@/components/ui/Sheet';
import {Field} from '@/components/ui/Field';
import {Button} from '@/components/ui/Button';
import UndoToast from '@/components/UndoToast';
import {modalReturnTarget, type FocusReturn} from '@/lib/ui/modal';
import {toLocalInput} from '@/lib/posts/eaten-at';
import {MED_UNITS, medEntrySaveEnabled, parseMedAmountInput, validMedName, validMedTimeInput, type MedEntry, type MedUnit} from '@/lib/meds/meds';
import type {UnitKey} from '@/components/MedEntries';

const UNIT_KEY: Record<MedUnit, UnitKey> = {
  mg: 'unitMg', mcg: 'unitMcg', g: 'unitG', IU: 'unitIU', mL: 'unitMl',
  tablet: 'unitTablet', capsule: 'unitCapsule', dose: 'unitDose',
};

// Mounted once alongside IntakeSheet. The fan, the day rows and edit/delete
// meet here through open-entry, edit-meds-entry and close-sheets.
export default function MedsVitaminsSheet() {
  const t = useTranslations('meds');
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<MedEntry | null>(null);
  const [name, setName] = useState('');
  const [amount, setAmount] = useState('');
  const [unit, setUnit] = useState<MedUnit>('mg');
  const [timeValue, setTimeValue] = useState('');
  const [recent, setRecent] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const person = useRef<string | null>(null); // Who opened the sheet: the entry is saved as theirs or not at all.
  const [error, setError] = useState('');
  const [errorKind, setErrorKind] = useState<'save' | 'delete' | 'time'>('save');
  const [returnFocus, setReturnFocus] = useState<FocusReturn>({trigger: null});
  const [toast, setToast] = useState<{entry: MedEntry} | null>(null);
  const [toastError, setToastError] = useState('');

  const loadRecent = () => {
    void fetch('/api/meds-vitamins', {cache: 'no-store'}).then(async response => {
      if (!response.ok) return;
      const data = await response.json();
      if (Array.isArray(data?.recent)) setRecent(data.recent.filter((value: unknown): value is string => typeof value === 'string').slice(0, 8));
    }).catch(() => {});
  };

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    const openNew = (event: Event) => {
      const detail = (event as CustomEvent<{entry?: string; returnFocus?: HTMLElement | null}>).detail;
      if (detail?.entry !== 'meds') return;
      setReturnFocus(modalReturnTarget(detail.returnFocus ?? document.activeElement));
      setEditing(null); setName(''); setAmount(''); setUnit('mg'); setTimeValue(toLocalInput(new Date()));
      setToast(null); setToastError('');
      setError(''); setErrorKind('save'); setBusy(false); person.current = storedSessionOwner(); setOpen(true); loadRecent();
    };
    const openEdit = (event: Event) => {
      const entry = (event as CustomEvent<{entry?: MedEntry}>).detail?.entry;
      if (!entry || typeof entry.id !== 'string') return;
      setReturnFocus(modalReturnTarget(document.activeElement));
      setEditing(entry); setName(entry.name); setAmount(String(entry.amount)); setUnit(entry.unit);
      setTimeValue(toLocalInput(new Date(entry.takenAt)));
      setToast(null); setToastError('');
      setError(''); setErrorKind('save'); setBusy(false); person.current = storedSessionOwner(); setOpen(true); loadRecent();
    };
    const close = () => { setOpen(false); setEditing(null); };
    window.addEventListener('open-entry', openNew);
    window.addEventListener('edit-meds-entry', openEdit);
    window.addEventListener('close-sheets', close);
    return () => {
      window.removeEventListener('open-entry', openNew);
      window.removeEventListener('edit-meds-entry', openEdit);
      window.removeEventListener('close-sheets', close);
    };
  }, []);

  const save = async () => {
    if (busy) return;
    const cleanName = validMedName(name), amountValue = parseMedAmountInput(amount), when = new Date(timeValue);
    if (cleanName === null || amountValue === null || !Number.isFinite(when.getTime()) || !validMedTimeInput(timeValue)) {
      setErrorKind('time'); setError(t('timeInvalid')); return;
    }
    setBusy(true); setError('');
    try {
      const body = JSON.stringify({name: cleanName, amount: amountValue, unit, taken_at: when.toISOString()});
      const response = editing
        ? await fetchAs(person.current, `/api/meds-vitamins/${editing.id}`, {method: 'PATCH', headers: {'Content-Type': 'application/json'}, body})
        : await fetchAs(person.current, '/api/meds-vitamins', {method: 'POST', headers: {'Content-Type': 'application/json'}, body});
      if (!response.ok) {
        if (response.status === 400) throw Object.assign(new Error('time'), {time: true});
        throw new Error('save');
      }
      const result = await response.json();
      const entry = result?.entry as MedEntry | undefined;
      if (!entry || typeof entry.id !== 'string') throw new Error('save');
      setOpen(false); setEditing(null);
      window.dispatchEvent(new CustomEvent('meds-changed', {detail: {entry}}));
    } catch (cause) {
      // The sheet stays open with the typed entry kept.
      if ((cause as {time?: boolean})?.time) { setErrorKind('time'); setError(t('timeInvalid')); }
      else { setErrorKind('save'); setError(t('saveFailed')); }
    } finally { setBusy(false); }
  };

  const remove = async () => {
    if (!editing || busy) return;
    setBusy(true); setError('');
    try {
      const response = await fetchAs(person.current, `/api/meds-vitamins/${editing.id}`, {method: 'DELETE'});
      if (!response.ok) throw new Error('delete');
      const removed = editing;
      setOpen(false); setEditing(null);
      window.dispatchEvent(new CustomEvent('meds-changed', {detail: {deleted: removed}}));
      setToast({entry: removed});
    } catch {
      setErrorKind('delete'); setError(t('deleteFailed'));
    } finally { setBusy(false); }
  };

  const undo = async () => {
    if (!toast) return;
    const entry = toast.entry;
    try {
      const response = await fetchAs(person.current, '/api/meds-vitamins', {
        method: 'POST', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({name: entry.name, amount: entry.amount, unit: entry.unit, taken_at: entry.takenAt}),
      });
      if (!response.ok) throw new Error('undo');
      setToast(null);
      window.dispatchEvent(new CustomEvent('meds-changed', {detail: {entry}}));
    } catch {
      setToast(null); setToastError(t('undoFailed'));
    }
  };

  const timeOk = validMedTimeInput(timeValue);
  const saveEnabled = medEntrySaveEnabled(name, amount, timeValue);
  return <>
    <Sheet open={open} onClose={() => { if (!busy) { setOpen(false); setEditing(null); } }} label={editing ? t('titleEdit') : t('titleNew')} returnFocus={returnFocus}>
      <div className="flex flex-col gap-[14px] pb-2">
        <h2 className="text-sheet-head">{editing ? t('titleEdit') : t('titleNew')}</h2>
        <Field label={t('nameLabel')} placeholder={t('namePlaceholder')} maxLength={60} value={name} disabled={busy} onChange={event => setName(event.target.value)} />
        {recent.length > 0 && <div className="flex flex-wrap items-center gap-2">
          <span className="text-meta text-muted">{t('recent')}</span>
          {recent.map(value => <button key={value} type="button" disabled={busy} onClick={() => setName(value)}
            className="min-h-tap rounded-chip border border-line px-3 text-detail active:bg-field">{value}</button>)}
        </div>}
        <Field label={t('amountLabel')} inputMode="decimal" value={amount} disabled={busy} onChange={event => setAmount(event.target.value)} />
        <label className="flex flex-col gap-grid">
          <span className="text-meta text-muted">{t('unitLabel')}</span>
          <select value={unit} disabled={busy} onChange={event => setUnit(event.target.value as MedUnit)}
            className="h-field-h rounded-field border border-line bg-white px-field-x text-body text-text">
            {MED_UNITS.map(value => <option key={value} value={value}>{t(UNIT_KEY[value])}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-grid">
          <span className="text-meta text-muted">{t('timeLabel')}</span>
          <span className="flex items-center gap-2">
            <input type="datetime-local" value={timeValue} disabled={busy} onChange={event => setTimeValue(event.target.value)}
              className="h-field-h min-w-0 flex-1 rounded-field border border-line bg-white px-field-x text-body text-text" />
            <button type="button" disabled={busy} onClick={() => setTimeValue(toLocalInput(new Date()))}
              className="min-h-tap shrink-0 rounded-field border border-line px-3 text-detail">{t('now')}</button>
          </span>
        </label>
        <p className="text-meta text-muted">{t('privacyLine')}</p>
        <p className="text-meta text-muted">{t('noCaloriesLine')}</p>
        {!timeOk && <p role="alert" className="text-detail text-muted">{t('timeInvalid')}</p>}
        {error && <div role="alert" className="flex items-center justify-between gap-3 text-detail text-muted">
          <span>{error}</span>
          {errorKind === 'save' && timeOk && <button type="button" disabled={busy} onClick={() => void save()} className="min-h-tap shrink-0 font-semibold text-text">{t('tryAgain')}</button>}
        </div>}
        <Button disabled={!saveEnabled || busy} onClick={() => void save()}>{busy ? t('saving') : t('save')}</Button>
        {editing && <Button variant="destructive" disabled={busy} onClick={() => void remove()}>{busy ? t('deleting') : t('deleteEntry')}</Button>}
      </div>
    </Sheet>
    {toast && (() => {
      // A native modal dialog (the day story) paints above ordinary fixed
      // elements; its portal host is the story dialog itself, so the Undo
      // toast lands in the same top layer as the sheet.
      const host = typeof document === 'undefined' || typeof document.querySelector !== 'function' ? null : document.querySelector<HTMLElement>('[role="dialog"][aria-modal="true"]');
      const element = <UndoToast key={toast.entry.id} text={t('deleted')} onUndo={undo} ms={4000}/>;
      return host ? createPortal(element, host) : element;
    })()}
    {toastError && (() => {
      const host = typeof document === 'undefined' || typeof document.querySelector !== 'function' ? null : document.querySelector<HTMLElement>('[role="dialog"][aria-modal="true"]');
      const element = <div role="alert" className="fixed inset-x-inset bottom-[100px] z-[80] rounded-card bg-text p-4 text-detail text-surface">
        {toastError}<button type="button" onClick={() => setToastError('')} className="ml-3">{t('dismiss')}</button>
      </div>;
      return host ? createPortal(element, host) : element;
    })()}
  </>;
}
