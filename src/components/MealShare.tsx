'use client';
import {Icon} from '@/components/ui/Icon';
import {profileActionClass} from '@/components/ui/profileAction';
import {ActionButton} from '@/components/ui/ActionButton';

import {useEffect, useRef, useState, useSyncExternalStore} from 'react';
import {useTranslations} from 'next-intl';
import {abortSignals} from '@/lib/cancellation';
import {createAttributionSequence,type ShareTarget} from '@/lib/sharing/attribution-client';
import {publicAppUrl} from '@/lib/brand';
import {canShareMeal, mealShareUrl, nativeMealShare} from '@/lib/sharing/share';

const subscribe = () => () => {};

/** `icon`: on a card, where a word would push the other controls about. */
export default function MealShare({postId, code, caption, icon}: {postId: string; code: string; caption: string; icon?: boolean}) {
  return <LinkShare key={postId+':'+code} id={postId} url={mealShareUrl(code)} title={caption.trim()} icon={icon}/>;
}

export function ProfileShare({handle,name,signedIn=true}:{handle:string;name:string|null;signedIn?:boolean}) {
  const t=useTranslations('post.share');
  const trimmed=name?.trim();
  return <LinkShare key={handle+':'+signedIn} id={handle} url={publicAppUrl('/people/'+encodeURIComponent(handle))}
    title={trimmed?t('profileShareTitle',{name:trimmed,handle}):t('profileShareTitleNoName',{handle})} profile prepare={signedIn}/>;
}

function LinkShare({id,url,title,profile=false,prepare=true,icon=false}:{icon?:boolean;id:string;url:string;title:string;profile?:boolean;prepare?:boolean}) {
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
    const timer = setTimeout(() => setStatus('idle'), icon ? 4000 : 1500);
    return () => clearTimeout(timer);
  }, [busy, status, copyVersion, icon]);

  useEffect(() => {
    if (!prepare) return;
    const scope = abortSignals.scope([], 5000);
    const target:ShareTarget = profile ? {kind:'profile',handle:id,private:false} : {kind:'meal',id,private:false};
    void attribution.prepare(url, target, scope.signal)
      .then(link => {
        if (!scope.signal.aborted) setPrepared(link);
      })
      .finally(() => scope.dispose());
    return () => {
      scope.abort();
      scope.dispose();
    };
  }, [attribution, copyVersion, id, prepare, profile, url]);

  async function share() {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    try {
      if (!copy) {
        const result = await nativeMealShare(address, title || t('sharedMeal'), navigator);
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

  return <div className={profile ? 'min-w-0 flex-1' : 'shrink-0'}>
    {profile
      ? <ActionButton variant="secondary" pending={busy} done={status === 'copied'} doneLabel={t('linkCopied')}
          busyLabel={t('loading')} className={`${profileActionClass} w-full`} onClick={() => void share()}>{t(copy ? 'copyLink' : 'shareProfile')}</ActionButton>
      : copy && icon
      ? <button type="button" disabled={busy} className="-my-[10px] flex size-11 items-center justify-center text-text" onClick={() => void share()} aria-label={t('copyLink')}><Icon name="link"/></button>
      : copy
      ? <ActionButton variant="plain" pending={busy} done={status === 'copied'}
          doneLabel={<><Icon name="check" size={14}/><span className="max-w-[6em] whitespace-normal [overflow-wrap:anywhere]">{t('linkCopied')}</span></>}
          busyLabel={t('loading')} className="-mx-1 min-h-12 min-w-11 px-1 text-detail active:bg-[#EFECE6] [&_[data-action-label]]:!justify-self-end [&_[data-action-label][aria-hidden=true]]:hidden" onClick={() => void share()}>{t('copyLink')}</ActionButton>
      : <button type="button" disabled={busy} className={icon ? '-my-[10px] flex size-11 items-center justify-center text-text' : 'flex min-h-tap items-center justify-center rounded-field px-2 text-detail'} onClick={() => void share()} aria-label={t('shareMeal')}>
        <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M7 9H4v12h16V9h-3M12 15V2m-4 4 4-4 4 4"/></svg>
      </button>}
    {icon && status === 'copied' && <div role="status" className="phrases fixed inset-x-inset bottom-[calc(100px+env(safe-area-inset-bottom))] z-[80] mx-auto flex h-[52px] max-w-phone items-center rounded-card bg-text px-4 text-comment text-surface">{t('linkCopiedToast')}</div>}
    {(status === 'shareFailed' || status === 'copyFailed') &&
      <p role="alert" className="max-w-[12rem] text-detail text-muted">{t(status === 'shareFailed' ? 'nativeShareFailed' : 'copyFailed')}</p>}
  </div>;
}
