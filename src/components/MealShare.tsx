'use client';
import {Icon} from '@/components/ui/Icon';
import {ActionButton} from '@/components/ui/ActionButton';

import {useEffect, useRef, useState, useSyncExternalStore} from 'react';
import {useTranslations} from 'next-intl';
import {abortSignals} from '@/lib/cancellation';
import {createAttributionSequence} from '@/lib/sharing/attribution-client';
import {canShareMeal, mealShareUrl, nativeMealShare} from '@/lib/sharing/share';

const subscribe = () => () => {};

export default function MealShare({postId, code, caption}: {postId: string; code: string; caption: string}) {
  return <PublicMealShare key={postId+':'+code} postId={postId} url={mealShareUrl(code)} caption={caption}/>;
}

function PublicMealShare({postId, url, caption}: {postId: string; url: string; caption: string}) {
  const t = useTranslations('post.share');
  const [attribution] = useState(createAttributionSequence);
  const [prepared, setPrepared] = useState<string | null>(null);
  const [copyVersion, setCopyVersion] = useState(0);
  const address = prepared ?? url;
  const native = useSyncExternalStore(subscribe, () => canShareMeal(address, navigator), () => false);
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<'idle' | 'copied' | 'shareFailed' | 'copyFailed'>('idle');
  const copy = !native || status !== 'idle';

  useEffect(() => {
    if (status !== 'copied' || busy) return;
    const timer = setTimeout(() => setStatus('idle'), 1500);
    return () => clearTimeout(timer);
  }, [busy, status, copyVersion]);

  useEffect(() => {
    const scope = abortSignals.scope([], 5000);
    void attribution.prepare(url, {kind: 'meal', id: postId, private: false}, scope.signal)
      .then(link => {
        if (!scope.signal.aborted) setPrepared(link);
      })
      .finally(() => scope.dispose());
    return () => {
      scope.abort();
      scope.dispose();
    };
  }, [attribution, copyVersion, postId, url]);

  async function share() {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    try {
      if (!copy) {
        const result = await nativeMealShare(address, caption.trim() || t('sharedMeal'), navigator);
        if (result === 'cancelled') return;
      } else {
        await navigator.clipboard.writeText(address);
        setStatus('copied');
      }
      setPrepared(null);
      setCopyVersion(version => version + 1);
    } catch {
      setStatus(copy ? 'copyFailed' : 'shareFailed');
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  return <div className="shrink-0">
    {copy
      ? <ActionButton variant="plain" pending={busy} done={status === 'copied'}
          doneLabel={<><Icon name="check" size={14}/><span className="max-w-[6em] whitespace-normal [overflow-wrap:anywhere]">{t('linkCopied')}</span></>}
          busyLabel={t('loading')} className="min-h-12 min-w-11 px-4 text-detail active:bg-[#EFECE6]" onClick={() => void share()}>{t('copyLink')}</ActionButton>
      : <button type="button" disabled={busy} className="flex min-h-tap items-center justify-center rounded-field px-2 text-detail" onClick={() => void share()} aria-label={t('shareMeal')}>
        <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M7 9H4v12h16V9h-3M12 15V2m-4 4 4-4 4 4"/></svg>
      </button>}
    {(status === 'shareFailed' || status === 'copyFailed') &&
      <p role="alert" className="max-w-[12rem] text-detail text-muted">{t(status === 'shareFailed' ? 'nativeShareFailed' : 'copyFailed')}</p>}
  </div>;
}
