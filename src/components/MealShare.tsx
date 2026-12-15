'use client';

import {useRef, useState, useSyncExternalStore} from 'react';
import {useTranslations} from 'next-intl';
import {canShareMeal, mealShareUrl, nativeMealShare} from '@/lib/sharing/share';

const subscribe = () => () => {};

export default function MealShare({code, caption}: {code: string; caption: string}) {
  return <PublicMealShare key={code} url={mealShareUrl(code)} caption={caption}/>;
}

function PublicMealShare({url, caption}: {url: string; caption: string}) {
  const t = useTranslations('post.share');
  const native = useSyncExternalStore(subscribe, () => canShareMeal(url, navigator), () => false);
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<'idle' | 'copied' | 'shareFailed' | 'copyFailed'>('idle');
  const copy = !native || status !== 'idle';

  async function share() {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    try {
      if (!copy) {
        await nativeMealShare(url, caption.trim() || t('sharedMeal'), navigator);
      } else {
        await navigator.clipboard.writeText(url);
        setStatus('copied');
      }
    } catch {
      setStatus(copy ? 'copyFailed' : 'shareFailed');
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  return <div className="shrink-0">
    <button type="button" disabled={busy} className="flex min-h-tap items-center justify-center gap-2 rounded-field px-2 text-detail" onClick={() => void share()} aria-label={copy ? undefined : t('shareMeal')}>
      {copy ? t(status === 'copied' ? 'linkCopied' : 'copyLink') : <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M7 9H4v12h16V9h-3M12 15V2m-4 4 4-4 4 4"/></svg>}
    </button>
    {status === 'copied' && <span role="status" className="sr-only">{t('linkCopied')}</span>}
    {(status === 'shareFailed' || status === 'copyFailed') &&
      <p role="alert" className="max-w-[12rem] text-detail text-muted">{t(status === 'shareFailed' ? 'nativeShareFailed' : 'copyFailed')}</p>}
  </div>;
}
