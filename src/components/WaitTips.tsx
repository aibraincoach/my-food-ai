'use client';

import { useState, useSyncExternalStore } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/Button';
import { dismissHint } from '@/lib/profile/hints';
import { Icon } from '@/components/ui/Icon';
import { markHintSeenLocally } from '@/lib/posts/wait-stats-client';
import {
  dismissMealTip,
  dismissWaitTipsForever,
  readMealTipDismissed,
  showWaitTipsForeverBar,
  subscribeWaitTipSync,
} from '@/lib/posts/wait-tips-sync';

const TIP_KEYS = ['waitTip1', 'waitTip2', 'waitTip3'] as const;

function tipHidden(postId: string, hintsSeen: string[]) {
  return hintsSeen.includes('wait_tips') || readMealTipDismissed(postId);
}

export default function WaitTips({ postId, hintsSeen }: { postId: string; hintsSeen: string[] }) {
  const t = useTranslations('post');
  const [index, setIndex] = useState(0);
  const [busy, setBusy] = useState(false);
  const hidden = useSyncExternalStore(
    (onStore) => subscribeWaitTipSync(postId, onStore),
    () => tipHidden(postId, hintsSeen),
    () => tipHidden(postId, hintsSeen),
  );

  if (hidden) return null;

  const dismissForever = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await dismissHint('wait_tips');
      showWaitTipsForeverBar();
      markHintSeenLocally('wait_tips');
      dismissWaitTipsForever();
    } catch {
      /* keep tips visible so the person can retry */
    } finally {
      setBusy(false);
    }
  };

  const dismissMeal = () => {
    dismissMealTip(postId);
  };

  return (
      <aside className="relative mt-2 rounded-xl border border-hairline bg-surface px-3 py-3 text-[13px] text-text">
        <button
          type="button"
          aria-label={t('waitTipCloseMeal')}
          className="absolute right-2 top-2 flex min-h-tap min-w-tap items-center justify-center text-muted"
          onClick={dismissMeal}
        >
          <Icon name="close" size={16} />
        </button>
        <p className="pr-11 text-meta text-muted">{t('waitTipHeading', { current: index + 1 })}</p>
        <p data-wait-tip className="mt-1 pr-11">{t(TIP_KEYS[index])}</p>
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