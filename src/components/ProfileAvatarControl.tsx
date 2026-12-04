'use client';
import {DisplayError} from '@/i18n/display-error';
import {useApiFailureText} from '@/i18n/api-error-text';
import {useTranslations} from 'next-intl';
import {useRef, useState, useSyncExternalStore, type ChangeEvent} from 'react';
import Avatar from '@/components/Avatar';
import {Sheet} from '@/components/ui/Sheet';

// Do not accept a photo-menu click before its client handler is attached.
const subscribeReady=()=>()=>{};
const clientReady=()=>true,serverReady=()=>false;
export default function ProfileAvatarControl({
  userId,
  handle,
  initialMediaId,
}: {
  userId: string;
  handle: string;
  initialMediaId: string | null;
}) {
  const ready=useSyncExternalStore(subscribeReady,clientReady,serverReady);
  const apiError=useApiFailureText();
 const t=useTranslations('profile');
  const [mediaId, setMediaId] = useState(initialMediaId);
  const [menu, setMenu] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const galleryRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);

  const notify = (next: string | null) => {
    setMediaId(next);
    window.dispatchEvent(new CustomEvent('profile-identity-changed', {detail: {avatarMediaId: next}}));
  };

  const upload = async (file: File) => {
    setBusy(true);
    setError('');
    try {
      const body = new FormData();
      body.set('photo', file);
      const response = await fetch('/api/profile/avatar', {method: 'POST', body});
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new DisplayError(apiError(payload,"route_b01b8dcc9403"));
      notify(typeof payload.avatar_media_id === 'string' ? payload.avatar_media_id : null);
      setMenu(false);
    } catch (cause) {
      setError(cause instanceof DisplayError ? cause.message : t('photoSaveFailed'));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/profile/avatar', {method: 'DELETE'});
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new DisplayError(apiError(payload,"route_0c82f1c92275"));
      notify(null);
      setMenu(false);
    } catch (cause) {
      setError(cause instanceof DisplayError ? cause.message : t('photoRemoveFailed'));
    } finally {
      setBusy(false);
    }
  };

  const onPick = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) await upload(file);
  };

  return (
    <>
      <button
        type="button"
        aria-label={t('picture')}
        disabled={busy||!ready}
        onClick={() => setMenu(true)}
        className="hidden desktop:flex desktop:shrink-0 disabled:opacity-50"
      >
        <Avatar userId={userId} mediaId={mediaId} handle={handle} sizePx={88} textClassName="text-[32px] font-semibold" />
      </button>
      <button
        type="button"
        aria-label={t('picture')}
        disabled={busy||!ready}
        onClick={() => setMenu(true)}
        className="desktop:hidden disabled:opacity-50"
      >
        <Avatar userId={userId} mediaId={mediaId} handle={handle} sizePx={64} textClassName="text-avatar" />
      </button>
      <input ref={galleryRef} type="file" accept="image/*" className="hidden" onChange={onPick} />
      <input ref={cameraRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={onPick} />
      <Sheet open={menu} onClose={() => !busy && setMenu(false)} label={t('picture')}>
        <div className="flex flex-col gap-2 px-4 pb-6 pt-2">
          <button type="button" disabled={busy||!ready} className="min-h-tap rounded-field px-3 text-left text-body" onClick={() => cameraRef.current?.click()}>
            {t('takePhoto')}
          </button>
          <button type="button" disabled={busy||!ready} className="min-h-tap rounded-field px-3 text-left text-body" onClick={() => galleryRef.current?.click()}>
            {t('choosePhoto')}
          </button>
          {mediaId ? (
            <button type="button" disabled={busy||!ready} className="min-h-tap rounded-field px-3 text-left text-body text-muted" onClick={() => void remove()}>
              {t('remove')}
            </button>
          ) : null}
          {error ? <p role="alert" className="px-3 text-detail text-muted">{error}</p> : null}
        </div>
      </Sheet>
    </>
  );
}
