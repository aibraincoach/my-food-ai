'use client';

import ThumbsFeedback from '@/components/ThumbsFeedback';

/** #1597 B3: question + thumbs on their own row (not inside the 66px PostActions slot). */
export default function EstimateFeedbackRow({
  postId,
  modelCommentId,
  fingerprint,
  className = 'px-inset pb-2',
}: {
  postId: string;
  modelCommentId: string | null;
  fingerprint: string | null;
  className?: string;
}) {
  if (!modelCommentId || !fingerprint) return null;
  return (
    <div className={className}>
      <ThumbsFeedback postId={postId} modelCommentId={modelCommentId} fingerprint={fingerprint} />
    </div>
  );
}