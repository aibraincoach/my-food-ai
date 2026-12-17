'use client';
import {useLocale, useTranslations} from 'next-intl';
import {useEffect, useRef, useState} from 'react';
import {canShareCardFile, nativeShareCardFile, saveCardFile, SHARE_CARD_FILENAME} from '@/lib/sharing/share-card';

type Props = {postId: string; owner: boolean; mealKey: string};

export default function ShareCardPicture(props: Props) {
  return props.owner ? <OwnerShareCardPicture {...props} /> : null;
}

function OwnerShareCardPicture({postId, mealKey}: Props) {
  const t = useTranslations('post.share');
  const locale = useLocale();
  const key = `${postId}:${locale}:${mealKey}`;
  // Busy and status belong to the meal/language they were produced for; a
  // different key reads as idle without a reset effect.
  const [busyState, setBusyState] = useState<{busy: boolean; key: string}>({busy: false, key});
  const busy = busyState.key === key ? busyState.busy : false;
  const [statusState, setStatusState] = useState<{status: 'idle' | 'error' | 'saved'; key: string}>({status: 'idle', key});
  const status = statusState.key === key ? statusState.status : 'idle';
  const running = useRef(false);
  const request = useRef<AbortController | null>(null);
  const cached = useRef<{key: string; file: File} | null>(null);
  const latest = useRef({postId, locale, mealKey});
  const mounted = useRef(true);

  useEffect(() => {
    latest.current = {postId, locale, mealKey};
  }, [postId, locale, mealKey]);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  // A new meal or language abandons the previous render; the new key starts ready.
  useEffect(() => {
    running.current = false;
    return () => {
      request.current?.abort();
      request.current = null;
      running.current = false;
    };
  }, [key]);

  useEffect(() => {
    if (status !== 'saved') return;
    const timer = setTimeout(() => setStatusState(current => current.key === key && current.status === 'saved' ? {...current, status: 'idle'} : current), 3500);
    return () => clearTimeout(timer);
  }, [status, key]);

  async function share() {
    if (running.current) return;
    running.current = true;
    const controller = new AbortController();
    request.current = controller;
    const cachedFile = cached.current?.key === key ? cached.current.file : null;
    // A kept picture opens the share sheet at once without a making state.
    if (!cachedFile) setBusyState({busy: true, key});
    setStatusState({status: 'idle', key});
    const isCurrent = () => mounted.current && latest.current.postId === postId && latest.current.locale === locale && latest.current.mealKey === mealKey;
    try {
      let file = cachedFile;
      if (!file) {
        const response = await fetch(`/api/posts/${postId}/card-image`, {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({locale}),
          cache: 'no-store',
          signal: controller.signal,
        });
        if (!response.ok) throw new Error('Card image request failed');
        const blob = await response.blob();
        if (!blob || blob.size === 0 || !blob.type.startsWith('image/png')) throw new Error('Invalid card image');
        file = new File([blob], SHARE_CARD_FILENAME, {type: 'image/png'});
        cached.current = {key, file};
      }
      // The meal, language or page changed while the picture was being made.
      if (!isCurrent()) return;
      if (canShareCardFile(file, navigator)) {
        try {
          await nativeShareCardFile(file, navigator);
        } catch (error) {
          // The first tap awaits the render, which can outlast the gesture window;
          // save the made picture instead of reporting a failure.
          if (error && typeof error === 'object' && 'name' in error && error.name === 'NotAllowedError') {
            if (!isCurrent()) return;
            saveCardFile(file);
            setStatusState({status: 'saved', key});
          } else throw error;
        }
      } else {
        saveCardFile(file);
        setStatusState({status: 'saved', key});
      }
    } catch (error) {
      if (isCurrent() && !(error && typeof error === 'object' && 'name' in error && error.name === 'AbortError')) setStatusState({status: 'error', key});
    } finally {
      if (request.current === controller) {
        request.current = null;
        running.current = false;
        if (mounted.current) setBusyState({busy: false, key});
      }
    }
  }

  const failed = status === 'error';
  return <div className="flex w-full flex-col gap-[10px]">
    <button type="button" aria-busy={busy || undefined} aria-disabled={busy || undefined}
      onClick={() => { if (!busy) void share(); }}
      className={`flex min-h-12 w-full items-center justify-center gap-2 rounded-field px-4 text-body font-semibold ${busy || failed ? 'bg-text text-surface active:bg-[#3B3935]' : 'border border-line bg-white text-text active:bg-[#EFECE6]'}`}>
      {busy
        ? <><span aria-hidden="true" className="size-3.5 animate-spin motion-reduce:animate-none rounded-full border-2 border-surface/30 border-t-surface"/>{t('makingPicture')}</>
        : failed ? t('tryAgain')
        : <><svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="shrink-0"><path d="M7 9H4v12h16V9h-3M12 15V2m-4 4 4-4 4 4"/></svg>{t('shareCardAsPicture')}</>}
    </button>
    {failed && <div className="flex items-start gap-2 pt-1">
      <span aria-hidden="true" className="mt-1.5 size-2 shrink-0 rounded-full bg-accent"/>
      <p role="alert" className="text-comment leading-[1.45] text-text">{t('pictureFailed')}</p>
    </div>}
    {status === 'saved' && <p role="status" className="text-detail text-muted">{t('pictureSaved')}</p>}
  </div>;
}
