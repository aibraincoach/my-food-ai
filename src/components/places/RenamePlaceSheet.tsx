'use client';
import {useEffect, useState} from 'react';
import {Sheet} from '@/components/ui/Sheet';
import {Button} from '@/components/ui/Button';
import {useTranslations} from 'next-intl';
import {PLACE_NAME_MAX, placeNameLength, placeNameTooLong, trimPlaceName} from '@/lib/places/types';

export default function RenamePlaceSheet({
  open, placeId, initialName, onClose, onRenamed,
}: {
  open: boolean;
  placeId: string;
  initialName: string;
  onClose: () => void;
  onRenamed: () => void | Promise<void>;
}) {
  const t = useTranslations('place');
  const [name, setName] = useState(initialName);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const tooLong = placeNameTooLong(name);

  useEffect(() => {
    if (open) setName(initialName);
  }, [open, initialName]);

  const save = async () => {
    const trimmed = trimPlaceName(name);
    if (!trimmed || tooLong || busy || trimmed === trimPlaceName(initialName)) {
      onClose();
      return;
    }
    setBusy(true);
    setError(false);
    try {
      const response = await fetch(`/api/places/${placeId}`, {
        method: 'POST', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({action: 'rename', name: trimmed}),
      });
      if (!response.ok) throw Error();
      await onRenamed();
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet open={open} modal onClose={() => { if (!busy) onClose(); }} label={t('renamePlace')} panelStyle={{paddingTop: 12, paddingBottom: 34}}>
      <h2 className="text-sheet-head">{t('renamePlace')}</h2>
      <label className="mt-3 block text-detail">
        <input value={name} onChange={event => setName(event.target.value)} maxLength={PLACE_NAME_MAX + 5}
          className="mt-1 h-tap w-full rounded-field border border-line px-3" aria-describedby="rename-place-hint"/>
      </label>
      <p id="rename-place-hint" className="text-meta text-muted">{t('nameHint', {count: placeNameLength(trimPlaceName(name)), max: PLACE_NAME_MAX})}</p>
      {tooLong && <p role="alert" className="text-meta text-muted">{t('nameTooLong')}</p>}
      {error && <p role="alert" className="text-meta text-muted">{t('saveFailed')}</p>}
      <Button disabled={busy || !trimPlaceName(name) || tooLong} onClick={() => void save()}>{t('save')}</Button>
      <Button variant="secondary" disabled={busy} onClick={onClose}>{t('cancel')}</Button>
    </Sheet>
  );
}