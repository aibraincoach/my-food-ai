'use client';

import { useEffect, useSyncExternalStore } from 'react';
import { useTranslations } from 'next-intl';
import { usePushDeliveryView } from '@/lib/push/delivery-view';
import { mealWaitKindFromPost } from '@/lib/posts/meal-wait-kind';
import { waitStateLines, type WaitStateInput } from '@/lib/posts/wait-state';
import { currentNow, subscribeNow } from '@/lib/posts/wait-now-client';
import { currentWaitStats, subscribeWaitStats } from '@/lib/posts/wait-stats-client';
import { ensureWaitStatsLoaded } from '@/lib/posts/wait-stats-fetch';
import type { FeedPost } from '@/lib/posts/feed';
import WaitTips from '@/components/WaitTips';

type WaitingPost = Pick<
  FeedPost,
  'status' | 'fail_reason' | 'created_at' | 'photoUrl' | 'slides' | 'needs_input' | 'question'
>;

export default function WaitExpectationLines({
  post,
  uploading = false,
  accountId,
}: {
  post: WaitingPost;
  uploading?: boolean;
  accountId?: string | null;
}) {
  const t = useTranslations('post');
  const stats = useSyncExternalStore(subscribeWaitStats, currentWaitStats, () => null);
  const now = useSyncExternalStore(subscribeNow, currentNow, () => 0);
  const push = usePushDeliveryView(accountId);

  useEffect(() => {
    ensureWaitStatsLoaded();
  }, []);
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
    uploading,
  };
  const lines = waitStateLines(input);

  return (
    <div className="flex flex-col gap-1 text-detail text-muted">
      {lines.databaseMessage && <p>{t(lines.databaseMessage)}</p>}
      {lines.takingLonger && <p>{t('waitTakingLonger')}</p>}
      {lines.waitCopy.show && (
        <p>
          {t('waitUsuallyAbout', { minutes: lines.waitCopy.typicalMinutes })}{' '}
          {t('waitMostFinishWithin', { minutes: lines.waitCopy.withinMinutes })}
        </p>
      )}
      {lines.workingOut && <p>{t('workingOutNutrition')}</p>}
      {lines.leaveLine && <p>{t(lines.leaveLine)}</p>}
      {lines.showTips && stats && !stats.hintsSeen.includes('wait_tips') && stats.mealCount <= 2 && (
        <WaitTips hintsSeen={stats.hintsSeen} />
      )}
    </div>
  );
}