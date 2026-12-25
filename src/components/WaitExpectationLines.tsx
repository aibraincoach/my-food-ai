'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';
import { useTranslations } from 'next-intl';
import { mealWaitKindFromPost } from '@/lib/posts/meal-wait-kind';
import { waitStateLines, type WaitStateInput } from '@/lib/posts/wait-state';
import { currentNow, subscribeNow } from '@/lib/posts/wait-now-client';
import { currentWaitStats, subscribeWaitStats } from '@/lib/posts/wait-stats-client';
import { usePushPermissionView } from '@/lib/push/use-push-permission-view';
import type { FeedPost } from '@/lib/posts/feed';
import WaitTips, { useWaitTipsShown } from '@/components/WaitTips';
import { Button } from '@/components/ui/Button';
import { FOREVER_TIP_BAR_EVENT, claimForeverTipBarToast } from '@/lib/posts/wait-tips-sync';

type WaitingPost = Pick<
  FeedPost,
  'status' | 'fail_reason' | 'created_at' | 'photoUrl' | 'slides' | 'needs_input' | 'question'
>;

/** `again`: the meal had numbers already. Its age says nothing about this wait, so it gets no times and no tips: 'full' says why it waits and that new numbers are coming, 'why' only the first. `tips`: on the meal's own page only; several waiting meals on Home would repeat the card. */
export default function WaitExpectationLines({ post, postId, again, tips = false }: { post: WaitingPost; postId: string; again?: 'full' | 'why'; tips?: boolean }) {
  const t = useTranslations('post');
  const tFeed = useTranslations('feed');
  const [foreverBar, setForeverBar] = useState(false);
  useEffect(() => {
    const show = () => {
      if (claimForeverTipBarToast()) setForeverBar(true);
    };
    window.addEventListener(FOREVER_TIP_BAR_EVENT, show);
    return () => window.removeEventListener(FOREVER_TIP_BAR_EVENT, show);
  }, []);
  useEffect(() => {
    if (!foreverBar) return;
    const timer = setTimeout(() => setForeverBar(false), 5000);
    return () => clearTimeout(timer);
  }, [foreverBar]);
  const stats = useSyncExternalStore(subscribeWaitStats, currentWaitStats, () => null);
  const now = useSyncExternalStore(subscribeNow, currentNow, () => 0);
  const push = usePushPermissionView();
  const mealKind = mealWaitKindFromPost(post);
  const waitStats = mealKind === 'photo' ? stats?.photo : stats?.typed;
  const waitedMs = now - Date.parse(post.created_at);
  const waitingOnAnswer =
    post.status === 'needs_input' || Boolean(post.needs_input) || Boolean(post.question);
  const input: WaitStateInput = {
    status:
      post.status === 'queued'
        ? 'queued'
        : post.status === 'failed'
          ? 'failed'
          : post.status === 'needs_input'
            ? 'needs_input'
            : 'processing',
    failReason: post.fail_reason,
    mealKind,
    waitStats,
    waitedMs: Number.isFinite(waitedMs) ? waitedMs : undefined,
    push,
    waitingOnAnswer,
  };
  const lines = waitStateLines(input);
  const tipsShown = useWaitTipsShown(postId, tips && lines.showTips ? stats : null);
  // The first tip says the same as this line.
  const leaveLine = tipsShown && lines.leaveLine === 'leaveNotifyBlocked' ? null : lines.leaveLine;

  if (again) return <>
    {lines.databaseMessage && <p className="text-detail text-muted">{t(lines.databaseMessage)}</p>}
    {again === 'full' && lines.workingOut && <p className="text-detail text-muted">{t('workingOutNew')}</p>}
  </>;

  const openPushPrompt = () => {
    window.dispatchEvent(new CustomEvent('meal-push-prompt-open'));
  };

  return (
    <div className="flex flex-col gap-1 text-detail text-muted">
      {lines.databaseMessage && <p>{t(lines.databaseMessage)}</p>}
      {lines.takingLonger && <p>{t('waitTakingLonger')}</p>}
      {lines.longWaitNotify && <p>{t('leaveNotifyOn')}</p>}
      {lines.workingOut && <p>{t('workingOutNutrition')}</p>}
      {lines.waitCopy.show && (
        <p>
          {t('waitUsuallyAbout', { minutes: lines.waitCopy.typicalMinutes })}{' '}
          {t('waitMostFinishWithin', { minutes: lines.waitCopy.withinMinutes })}
        </p>
      )}
      {!lines.takingLonger && leaveLine && (
        <p className="flex flex-wrap items-center gap-x-1 gap-y-1">
          <span>{t(leaveLine)}</span>
          {lines.showTurnOn ? (
            <Button type="button" variant="secondary" className="inline-flex min-h-tap px-2 py-1 text-detail" onClick={openPushPrompt}>
              {t('waitTurnOn')}
            </Button>
          ) : null}
        </p>
      )}
      {lines.takingLonger && lines.showTurnOn && (
        <Button type="button" variant="secondary" className="self-start" onClick={openPushPrompt}>
          {tFeed('enableNotifications')}
        </Button>
      )}
      {tipsShown && <WaitTips postId={postId} />}
      {foreverBar ? (
        <div
          role="status"
          className="fixed inset-x-inset bottom-[calc(100px+env(safe-area-inset-bottom))] z-[80] mx-auto flex h-[52px] max-w-phone items-center rounded-card bg-text px-4 text-comment text-surface"
        >
          <span>{t('waitTipDismissForeverNote')}</span>
        </div>
      ) : null}
    </div>
  );
}