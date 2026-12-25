import WaitExpectationLines from '@/components/WaitExpectationLines';
import type { FeedPost } from '@/lib/posts/feed';

const PLACEHOLDER_PHOTO =
  'data:image/svg+xml,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 350 200"><rect fill="#E9E4DA" width="350" height="200"/><circle cx="175" cy="100" r="50" fill="#fff" stroke="#EDEAE4"/><ellipse cx="155" cy="95" rx="28" ry="21" fill="#D9B26B"/><ellipse cx="185" cy="105" rx="15" ry="13" fill="#C9D6A8"/></svg>',
  );

type WaitingPost = Pick<
  FeedPost,
  'status' | 'fail_reason' | 'created_at' | 'photoUrl' | 'slides' | 'needs_input' | 'question'
>;

export function Wait1597ProofCard({
  postId,
  post,
  layout,
  handle = 'You',
}: {
  postId: string;
  post: WaitingPost;
  layout: 'feed' | 'meal';
  handle?: string;
}) {
  const photoClass =
    layout === 'meal' ? 'aspect-[350/260] w-full max-w-[350px] rounded-[14px]' : 'aspect-[350/200] w-full rounded-xl';
  return (
    <article className="flex flex-col bg-surface text-text" data-proof-layout={layout}>
      <div className="flex min-h-[52px] items-center gap-[10px] px-inset">
        <span
          aria-hidden
          className="flex size-8 shrink-0 items-center justify-center rounded-full bg-text text-[11px] font-semibold text-surface"
        >
          R
        </span>
        <span className="min-w-0 flex-1 text-handle font-semibold">{handle}</span>
        <span className="text-meta text-muted">Just now</span>
      </div>
      <div className={layout === 'feed' ? 'px-inset' : 'px-screen-x'}>
        <img src={PLACEHOLDER_PHOTO} alt="" className={`${photoClass} object-cover`} />
      </div>
      <div className={`flex flex-col gap-2 pb-4 pt-2 ${layout === 'feed' ? 'px-inset' : 'px-screen-x'}`}>
        <WaitExpectationLines postId={postId} post={post} />
      </div>
    </article>
  );
}