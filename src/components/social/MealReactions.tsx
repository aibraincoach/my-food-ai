'use client';

import Link from 'next/link';
import {useRef, useState} from 'react';
import {useTranslations} from 'next-intl';
import {Icon} from '@/components/ui/Icon';
import {abortSignals} from '@/lib/cancellation';
import {withSharedReturn} from '@/lib/auth/shared-return';

type Props = {
  postId: string;
  likes?: number;
  comments?: number;
  liked?: boolean;
  signedIn: boolean;
  onJoin?: () => void;
};

export default function MealReactions({postId, likes = 0, comments = 0, liked = false, signedIn, onJoin}: Props) {
  const t = useTranslations('discover');
  const [current, setCurrent] = useState({liked, count: likes});
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const inflight = useRef(false);

  async function like() {
    if (!signedIn) return onJoin?.();
    if (inflight.current) return;
    inflight.current = true;
    setBusy(true);
    setError(false);
    try {
      const response = await fetch('/api/social/'+postId+'/like', {
        method: current.liked ? 'DELETE' : 'PUT',
        signal: abortSignals.timeout(8000),
      });
      if (!response.ok) throw Error();
      const result = await response.json();
      if (typeof result.liked !== 'boolean') throw Error();
      setCurrent(previous => ({
        liked: result.liked,
        count: Math.max(0, previous.count + Number(result.liked) - Number(previous.liked)),
      }));
    } catch {
      setError(true);
    } finally {
      setBusy(false);
      inflight.current = false;
    }
  }

  return <>
    <div className="flex min-h-11 items-center gap-5 text-[15px]">
      {!signedIn&&!onJoin
        ? <Link href={withSharedReturn('/sign-up','/social/'+postId)} aria-label={t('joinToComment')}
            className="flex min-h-11 items-center gap-1.5">
            <Icon name="heart" size={22}/><span>{current.count}</span>
          </Link>
        : <button type="button" onClick={()=>void like()} disabled={busy}
            aria-label={current.liked ? t('liked') : t('like')} aria-pressed={current.liked}
            className={'flex min-h-11 items-center gap-1.5 '+(current.liked ? 'text-accent' : '')}>
            <Icon name="heart" active={current.liked} size={22}/><span>{current.count}</span>
          </button>}
      <Link href={'/social/'+postId+'#meal-comments'} aria-label={t('commentCount',{count:comments})}
        className="flex min-h-11 items-center gap-1.5">
        <Icon name="comment" size={21}/><span>{comments}</span>
      </Link>
    </div>
    {error && <p role="alert" className="pb-1 text-[13px] text-muted">{t('likeFailed')}</p>}
  </>;
}
