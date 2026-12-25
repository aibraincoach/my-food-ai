'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/Button';
import { dismissHint } from '@/lib/profile/hints';

const TIP_KEYS = ['waitTip1', 'waitTip2', 'waitTip3'] as const;

export default function WaitTips({ hintsSeen }: { hintsSeen: string[] }) {
  const t = useTranslations('post');
  const [index, setIndex] = useState(0);
  const [hidden, setHidden] = useState(hintsSeen.includes('wait_tips'));
  const [busy, setBusy] = useState(false);
  if (hidden) return null;

  const dismissForever = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await dismissHint('wait_tips');
      setHidden(true);
    } catch {
      /* keep tips visible so the person can retry */
    } finally {
      setBusy(false);
    }
  };

  return (
    <aside className="mt-2 rounded-xl border border-hairline bg-surface px-3 py-3 text-[13px] text-text">
      <p className="text-meta text-muted">{t('waitTipHeading', { current: index + 1 })}</p>
      <p className="mt-1">{t(TIP_KEYS[index])}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {index < TIP_KEYS.length - 1 ? (
          <Button type="button" variant="secondary" onClick={() => setIndex((value) => value + 1)}>
            {t('waitTipNext')}
          </Button>
        ) : null}
        <Button type="button" variant="secondary" disabled={busy} onClick={() => void dismissForever()}>
          {t('waitTipDismiss')}
        </Button>
      </div>
    </aside>
  );
}