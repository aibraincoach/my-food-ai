'use client';
import {fetchAs} from '@/lib/auth/fetch-as';
import {storedSessionOwner} from '@/lib/auth/stored-session-owner';
import UndoToast from '@/components/UndoToast';
import {ActionButton} from '@/components/ui/ActionButton';

import Link from 'next/link';
import {createContext, useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode} from 'react';
import {useTranslations} from 'next-intl';
import {Icon} from '@/components/ui/Icon';
import {Sheet} from '@/components/ui/Sheet';
import {abortSignals} from '@/lib/cancellation';
import {withSharedReturn} from '@/lib/auth/shared-return';
import {commentCountDelta, resetCommentCountDelta, subscribeCommentCount} from '@/lib/social/comment-count';

type Props = {
  postId: string;
  likes?: number;
  comments?: number;
  liked?: boolean;
  signedIn: boolean;
  onJoin?: () => void;
  owner?: boolean;
  commentsHref?: string;
  media?: ReactNode;
};

export const PhotoLikeContext = createContext<(() => void) | null>(null);

export default function MealReactions({postId, likes = 0, comments = 0, liked = false, signedIn, onJoin, owner = false, commentsHref, media}: Props) {
  const t = useTranslations('discover');
  const [current, setCurrent] = useState({liked, count: likes, pop: false});
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [joinOpen, setJoinOpen] = useState(false);
  const inflight = useRef(false);
  const viewer = useRef<string | null>(null);
  useEffect(() => { viewer.current = storedSessionOwner(); }, []);
  const subscribeComments = useCallback((listener: () => void) => subscribeCommentCount(postId, listener), [postId]);
  const commentDelta = useSyncExternalStore(subscribeComments, () => commentCountDelta(postId), () => 0);
  const commentCount = Math.max(0, comments + commentDelta);
  // A new server count already includes the comments made in this browser.
  useEffect(() => { resetCommentCountDelta(postId); }, [comments, postId]);

  function join() {
    if (onJoin) onJoin();
    else setJoinOpen(true);
  }

  async function like(nextLiked: boolean) {
    if (owner) return;
    if (!signedIn) return join();
    if (inflight.current || current.liked === nextLiked) return;
    inflight.current = true;
    setBusy(true);
    setError(false);
    const before = current;
    const reaction = (liked: boolean) => ({
      liked,
      pop: nextLiked && liked,
      count: Math.max(0, before.count + Number(liked) - Number(before.liked)),
    });
    setCurrent(reaction(nextLiked));
    try {
      const response = await fetchAs(viewer.current, '/api/social/'+postId+'/like', {
        method: nextLiked ? 'PUT' : 'DELETE',
        signal: abortSignals.timeout(8000),
      });
      // Someone else signed in since this was drawn. Their next tap is their own.
      if (response.status === 403) viewer.current = storedSessionOwner();
      if (!response.ok) throw Error();
      const result = await response.json();
      if (typeof result.liked !== 'boolean') throw Error();
      setCurrent(reaction(result.liked));
    } catch {
      setCurrent({...before, pop: false});
      setError(true);
    } finally {
      setBusy(false);
      inflight.current = false;
    }
  }

  const countWidth = String(current.count + Number(!current.liked)).length;
  const returnTo='/social/'+postId;
  const countLabel=t('commentCount',{count:commentCount});
  const count=<><Icon name="comment" size={21}/><span>{commentCount}</span></>;
  const controlClass="flex min-h-11 items-center gap-1.5";
  return <>
    {media&&<PhotoLikeContext.Provider value={owner?null:()=>void like(true)}>{media}</PhotoLikeContext.Provider>}
    <div className={'flex min-h-11 items-center gap-5 text-[15px]'+(media!==undefined?' px-inset':'')}>
      {owner ? <span className={controlClass}>
        <Icon name="heart" size={22}/>
        <span aria-hidden="true">{likes}</span>
        <span className="sr-only">{t('likeCount',{count:likes})}</span>
      </span> : <ActionButton variant="plain" onClick={()=>void like(!current.liked)} pending={busy} busyLabel={t('loading')}
        aria-label={current.liked ? t('liked') : t('like')} aria-pressed={signedIn?current.liked:undefined}
        className={'min-h-12 min-w-11 px-4 active:bg-[#EFECE6]'+(current.liked ? ' text-accent' : '')}>
        <Icon name="heart" active={current.liked} size={22}
          className={'motion-safe:group-active/action:scale-90 '+(current.pop?'motion-safe:animate-[meal-like-pop_120ms_ease-out]':'')}/>
        <span className="text-left tabular-nums" style={{width: `${countWidth}ch`}}>{current.count}</span>
      </ActionButton>}
      {signedIn
        ? <Link href={commentsHref??returnTo+'#meal-comments'} aria-label={countLabel} className={controlClass}>{count}</Link>
        : <button type="button" onClick={join} aria-label={countLabel} className={controlClass}>{count}</button>}
    </div>
    {error && <UndoToast text={t('likeFailed')} ms={6000} placement="social" role="alert"/>}
    {!signedIn&&!onJoin&&<Sheet open={joinOpen} label={t('joinToComment')} onClose={()=>setJoinOpen(false)} modal>
      <h2 className="text-sheet-head">{t('joinToComment')}</h2>
      <p className="text-detail text-muted">{t('joinToCommentBody')}</p>
      <Link className="flex min-h-tap items-center justify-center rounded-field bg-text font-semibold text-surface"
        href={withSharedReturn('/sign-up',returnTo)}>{t('joinToCommentCreate')}</Link>
      <Link className="flex min-h-tap items-center justify-center font-semibold"
        href={withSharedReturn('/sign-in',returnTo)}>{t('joinToCommentSignIn')}</Link>
    </Sheet>}
  </>;
}
