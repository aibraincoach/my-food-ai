'use client';

import { useState, useSyncExternalStore } from 'react';
import { useTranslations } from 'next-intl';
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

const link = 'min-h-tap text-[13px] font-semibold underline underline-offset-[3px]';
const TIP_KEYS = ['waitTip1', 'waitTip2', 'waitTip3'] as const;

function tipHidden(postId: string, hintsSeen: string[]) {
  return hintsSeen.includes('wait_tips') || readMealTipDismissed(postId);
}

/** Tips show on a person's first two meals, until they close them. `null`: not known yet, or not wanted here. */
export function useWaitTipsShown(postId: string, stats: { hintsSeen: string[]; mealCount: number } | null) {
  const wanted = () => Boolean(stats && stats.mealCount <= 2 && !tipHidden(postId, stats.hintsSeen));
  return useSyncExternalStore((onStore) => subscribeWaitTipSync(postId, onStore), wanted, () => false);
}

export default function WaitTips({ postId, index, onIndex }: { postId: string; index: number; onIndex: (index: number) => void }) {
  const t = useTranslations('post');
  const [busy, setBusy] = useState(false);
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
      <aside className="relative mt-2 rounded-[12px] bg-card px-3 pb-1 pt-3 text-[13px] text-text">
        <button
          type="button"
          aria-label={t('waitTipCloseMeal')}
          className="absolute right-2 top-2 flex min-h-tap min-w-tap items-center justify-center text-muted"
          onClick={dismissMeal}
        >
          <Icon name="close" size={16} />
        </button>
        <p className="pr-11 text-[12px] font-semibold text-accent-deep">{t('waitTipHeading', { current: index + 1 })}</p>
        <p data-wait-tip className="phrases mt-1 pr-11">{t(TIP_KEYS[index])}</p>
        <div className="mt-2 flex flex-wrap gap-x-4">
          {index < TIP_KEYS.length - 1 ? (
            <button type="button" className={`${link} text-text`} onClick={() => onIndex(index + 1)}>
              {t('waitTipNext')}
            </button>
          ) : null}
          <button type="button" className={`${link} text-muted disabled:opacity-50`} disabled={busy} onClick={() => void dismissForever()}>
            {t('waitTipDismiss')}
          </button>
        </div>
      </aside>
  );
}