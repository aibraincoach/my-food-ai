'use client';
import {useEffect, useState} from 'react';
import {Sheet} from '@/components/ui/Sheet';
import {Button} from '@/components/ui/Button';
import {useTranslations} from 'next-intl';

export default function RemovePlaceSheet({
  open, postId, onClose, onRemoved,
}: {
  open: boolean;
  postId: string;
  onClose: () => void;
  onRemoved: () => void | Promise<void>;
}) {
  const t = useTranslations('place');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  useEffect(() => {
    if (!open) {
      setBusy(false);
      setError(false);
    }
  }, [open]);

  const remove = async () => {
    if (busy) return;
    setBusy(true); setError(false);
    try {
      const response = await fetch(`/api/posts/${postId}/place`, {
        method: 'POST', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({action: 'unlink'}),
      });
      if (!response.ok) throw Error();
      await onRemoved();
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet open={open} modal onClose={() => { if (!busy) onClose(); }} label={t('removeTitle')} panelStyle={{paddingTop: 12, paddingBottom: 34}}>
      <h2 className="text-sheet-head">{t('removeTitle')}</h2>
      <p className="text-detail text-muted">{t('removeBody')}</p>
      {error && <p role="alert" className="text-meta text-muted">{t('saveFailed')}</p>}
      <Button variant="secondary" disabled={busy} onClick={onClose}>{t('cancel')}</Button>
      <Button disabled={busy} onClick={() => void remove()}>{t('removePlace')}</Button>
    </Sheet>
  );
}