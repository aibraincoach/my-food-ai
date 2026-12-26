'use client';

import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { mealWaitKindFromPost } from '@/lib/posts/meal-wait-kind';
import { waitStateLines, type WaitStateInput } from '@/lib/posts/wait-state';
import { currentNow, subscribeNow } from '@/lib/posts/wait-now-client';
import { currentWaitStats, subscribeWaitStats } from '@/lib/posts/wait-stats-client';
import { usePushPermissionView } from '@/lib/push/use-push-permission-view';
import type { FeedPost } from '@/lib/posts/feed';
import WaitTips, { useWaitTipsShown } from '@/components/WaitTips';
import { FOREVER_TIP_BAR_EVENT, claimForeverTipBarToast } from '@/lib/posts/wait-tips-sync';

type WaitingPost = Pick<
  FeedPost,
  'status' | 'fail_reason' | 'created_at' | 'photoUrl' | 'slides' | 'needs_input' | 'question'
>;

const strong = (chunks: ReactNode) => <b className="font-semibold text-text">{chunks}</b>;

/** `again`: the meal had numbers already. Its age says nothing about this wait, so it gets no times and no tips: 'full' says that new numbers are coming and why it waits, 'why' only the second. `page`: the meal's own page. Only there the measured time, the offer to turn on notifications and the tips show; several waiting meals on Home would repeat them, and Home's text keeps one height in every state. */
export default function WaitExpectationLines({ post, postId, again, page = false }: { post: WaitingPost; postId: string; again?: 'full' | 'why'; page?: boolean }) {
  const t = useTranslations('post');
  const gap = useLocale() === 'ja' ? '' : ' ';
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
  const tipsShown = useWaitTipsShown(postId, page && lines.showTips ? stats : null);
  const [tip, setTip] = useState(0);
  // The first tip says the same as this line.
  const leaveLine = tipsShown && tip === 0 && lines.leaveLine === 'leaveNotifyBlocked' ? null : lines.leaveLine;

  const reason = lines.databaseMessage && t(lines.databaseMessage);
  if (again) return <>
    {again === 'full' && lines.workingOut && <p className="text-detail text-muted">{t('workingOutNew')}</p>}
    {reason && <p className="phrases text-detail text-muted">{reason}</p>}
  </>;

  if (!page) {
    return <div className="phrases flex flex-col gap-1 text-detail text-muted">
      {lines.workingOut && <p>{t('workingOutNutrition')}</p>}
      <p data-wait-reason className="min-h-[2lh]">{reason ?? (lines.takingLonger ? t('waitTakingLonger') + gap + t('longerNotifyOff') : lines.leaveLine && t('leaveNotifyBlocked'))}</p>
      {foreverBar && <ForeverBar />}
    </div>;
  }

  const time = lines.waitCopy;
  return (
    <div className="phrases flex flex-col gap-1 text-detail text-muted">
      {lines.workingOut && <p>{t('workingOutNutrition')}</p>}
      {reason && <p>{reason}</p>}
      {lines.takingLonger && <p>{t('waitTakingLonger')}</p>}
      {time.show && <p>
        {t.rich('waitUsuallyAbout', { minutes: time.typicalMinutes, b: strong })}
        {time.withinMinutes !== time.typicalMinutes && <>{gap}{t.rich('waitMostFinishWithin', { minutes: time.withinMinutes, b: strong })}</>}
      </p>}
      {leaveLine && <p>{t(leaveLine)}</p>}
      {lines.showTurnOn && <button type="button" className="relative mb-1 mt-1 self-start text-[13px] font-semibold text-text underline underline-offset-[3px] after:absolute after:-inset-x-2 after:-inset-y-[13px]" onClick={() => window.dispatchEvent(new CustomEvent('meal-push-prompt-open'))}>
        {t('waitTurnOn')}
      </button>}
      {tipsShown && <WaitTips postId={postId} index={tip} onIndex={setTip} />}
      {foreverBar && <ForeverBar />}
    </div>
  );
}

function ForeverBar() {
  const t = useTranslations('post');
  return <div
    role="status"
    className="fixed inset-x-inset bottom-[calc(100px+env(safe-area-inset-bottom))] z-[80] mx-auto flex h-[52px] max-w-phone items-center rounded-card bg-text px-4 text-comment text-surface"
  >
    <span>{t('waitTipDismissForeverNote')}</span>
  </div>;
}
