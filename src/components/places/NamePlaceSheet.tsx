'use client';
import {useEffect, useState} from 'react';
import {Sheet} from '@/components/ui/Sheet';
import {Button} from '@/components/ui/Button';
import {useTranslations} from 'next-intl';
import {PLACE_NAME_MAX, placeNameTooLong, trimPlaceName} from '@/lib/places/types';

const SUGGESTIONS = ['Home', 'Work', 'Café'] as const;

export default function NamePlaceSheet({
  open, postId, coords, onClose, onSaved,
}: {
  open: boolean;
  postId: string;
  coords: {lat: number; lng: number; accuracy_m?: number} | null;
  onClose: () => void;
  onSaved: () => void | Promise<void>;
}) {
  const t = useTranslations('place');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const tooLong = placeNameTooLong(name);

  useEffect(() => {
    if (!open) {
      setName('');
      setBusy(false);
      setError(false);
    }
  }, [open]);

  const save = async () => {
    const trimmed = trimPlaceName(name);
    if (!trimmed || tooLong || busy) return;
    setBusy(true); setError(false);
    try {
      const response = await fetch(`/api/posts/${postId}/place`, {
        method: 'POST', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          action: 'save',
          name: trimmed,
          ...(coords ? {lat: coords.lat, lng: coords.lng, accuracy_m: coords.accuracy_m} : {}),
        }),
      });
      if (!response.ok) throw Error();
      setName('');
      await onSaved();
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet open={open} modal onClose={() => { if (!busy) onClose(); }} label={t('nameThisPlace')} panelStyle={{paddingTop: 12, paddingBottom: 34}}>
      <h2 className="text-sheet-head">{t('nameThisPlace')}</h2>
      <MotionSuggestions onPick={value => setName(value)} t={t}/>
      <label className="mt-3 block text-detail">
        <input value={name} onChange={event => setName(event.target.value)} maxLength={PLACE_NAME_MAX + 5}
          className="mt-1 h-tap w-full rounded-field border border-line px-3" aria-describedby="place-name-hint"/>
      </label>
      <p id="place-name-hint" className="text-meta text-muted">{t('onlyYouSee')}</p>
      {tooLong && <p role="alert" className="text-meta text-muted">{t('nameTooLong')}</p>}
      {error && <p role="alert" className="text-meta text-muted">{t('saveFailed')}</p>}
      <Button disabled={busy || !trimPlaceName(name) || tooLong} onClick={() => void save()}>{t('save')}</Button>
      <Button variant="secondary" disabled={busy} onClick={onClose}>{t('notNow')}</Button>
    </Sheet>
  );
}

function MotionSuggestions({onPick, t}: {onPick: (value: string) => void; t: ReturnType<typeof useTranslations>}) {
  return (
    <div className="flex flex-wrap gap-2">
      {SUGGESTIONS.map(key => (
        <button key={key} type="button" className="rounded-pill border border-line px-3 py-1 text-meta"
          onClick={() => onPick(t(`suggest_${key}`))}>
          {t(`suggest_${key}`)}
        </button>
      ))}
    </div>
  );
}