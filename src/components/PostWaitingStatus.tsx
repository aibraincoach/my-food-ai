'use client';

/** @deprecated Use WaitExpectationLines; kept for how-it-works demo copy. */
import { useTranslations } from 'next-intl';
import { postWaitingView } from '@/lib/posts/post-waiting';

export default function PostWaitingStatus({ failReason }: { failReason?: string | null }) {
  const t = useTranslations('post');
  const view = postWaitingView(failReason);
  return (
    <>
      {view.message && <p className="text-detail text-muted">{t(view.message)}</p>}
      {view.workingOut && <p className="text-detail text-muted">{t('workingOutNutrition')}</p>}
    </>
  );
}