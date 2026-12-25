'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/Button';
import { dismissHint } from '@/lib/profile/hints';
import { Icon } from '@/components/ui/Icon';

const TIP_KEYS = ['waitTip1', 'waitTip2', 'waitTip3'] as const;
const mealDismissKey = (postId: string) => `wait-tip-dismissed:${postId}`;

function readMealDismissed(postId: string) {
  try {
    return localStorage.getItem(mealDismissKey(postId)) === '1';
  } catch {
    return false;
  }
}

export default function WaitTips({ postId, hintsSeen }: { postId: string; hintsSeen: string[] }) {
  const t = useTranslations('post');
  const [index, setIndex] = useState(0);
  const [hidden, setHidden] = useState(hintsSeen.includes('wait_tips') || readMealDismissed(postId));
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

  const dismissMeal = () => {
    try {
      localStorage.setItem(mealDismissKey(postId), '1');
    } catch {
      /* ignore */
    }
    setHidden(true);
  };

  return (
    <aside className="relative mt-2 rounded-xl border border-hairline bg-surface px-3 py-3 text-[13px] text-text">
      <button type="button" aria-label={t('waitTipCloseMeal')} className="absolute right-2 top-2 flex size-8 items-center justify-center text-muted" onClick={dismissMeal}>
        <Icon name="close" size={16} />
      </button>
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
        <p className="w-full text-meta text-faint">{t('waitTipDismissForeverNote')}</p>
      </div>
    </aside>
  );
}