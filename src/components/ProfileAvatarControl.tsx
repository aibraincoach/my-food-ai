'use client';
import {fetchAs} from '@/lib/auth/fetch-as';
import {storedSessionOwner} from '@/lib/auth/stored-session-owner';
import {useFailureMessages} from '@/i18n/failure-messages';
import {reencodeOriginal} from '@/lib/media/reencode';
import {CaptureFailureError,captureFailureText} from '@/lib/posts/capture-failure';
import {DisplayError} from '@/i18n/display-error';
import {useApiFailureText} from '@/i18n/api-error-text';
import {useTranslations} from 'next-intl';
import {useRef, useState, useSyncExternalStore, type ChangeEvent} from 'react';
import Avatar from '@/components/Avatar';
import {Button} from '@/components/ui/Button';
import {Icon} from '@/components/ui/Icon';
import {Sheet} from '@/components/ui/Sheet';

// Do not accept a photo-menu click before its client handler is attached.
const subscribeReady=()=>()=>{};
const clientReady=()=>true,serverReady=()=>false;
export default function ProfileAvatarControl({
  userId,
  handle,
  initialMediaId,
  variant='header',
  onIdentityChange,
}: {
  userId: string;
  handle: string;
  initialMediaId: string | null;
  variant?: 'header'|'editor';
  onIdentityChange?: (mediaId:string|null)=>void;
}) {
  const ready=useSyncExternalStore(subscribeReady,clientReady,serverReady);
  const apiError=useApiFailureText();
 const t=useTranslations('profile'),ts=useTranslations('social'),tf=useFailureMessages();
 const retry=useRef<(()=>Promise<void>)|null>(null);
  const [mediaId, setMediaId] = useState(initialMediaId);
  const [menu, setMenu] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const galleryRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);

  const notify = (next: string | null) => {
    setMediaId(next);
    onIdentityChange?.(next);
    window.dispatchEvent(new CustomEvent('profile-identity-changed', {detail: {avatarMediaId: next}}));
  };

  const upload = async (file: File) => {
    const person = storedSessionOwner(); // Preparing the photo takes a moment; it stays theirs.
    setBusy(true);
    setError('');
    try {
      const body = new FormData();
      const photo=await reencodeOriginal(file,1024);
      body.set('photo', photo, file.name.replace(/\.[^.]+$/,'')+'.jpg');
      const response = await fetchAs(person, '/api/profile/avatar', {method: 'POST', body});
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new DisplayError(apiError(payload,"route_b01b8dcc9403"));
      notify(typeof payload.avatar_media_id === 'string' ? payload.avatar_media_id : null);
      setMenu(false);
    } catch (cause) {
      setError(cause instanceof CaptureFailureError ? captureFailureText(cause.failure,tf)! : cause instanceof DisplayError ? cause.message : t('photoSaveFailed'));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    setError('');
    try {
      const response = await fetchAs(storedSessionOwner(), '/api/profile/avatar', {method: 'DELETE'});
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
    if (file){retry.current=()=>upload(file);await upload(file);}
  };

  return (
    <>
      {variant==='editor'?<button type="button" disabled={busy||!ready} onClick={()=>{setError('');setMenu(true);}} className="flex flex-col items-center gap-4 disabled:opacity-50"><Avatar userId={userId} mediaId={mediaId} handle={handle} sizePx={84} emptyPlaceholder textClassName="text-[32px] font-semibold"/><span className="text-[15px] font-semibold">{t('changePhoto')}</span></button>:<>
      <button
        type="button"
        aria-label={t('picture')}
        disabled={busy||!ready}
        onClick={() => {setError('');setMenu(true);}}
        className="hidden desktop:flex desktop:shrink-0 disabled:opacity-50"
      >
        <Avatar userId={userId} mediaId={mediaId} handle={handle} sizePx={88} textClassName="text-[32px] font-semibold" />
      </button>
      <button
        type="button"
        aria-label={t('picture')}
        disabled={busy||!ready}
        onClick={() => {setError('');setMenu(true);}}
        className="relative desktop:hidden disabled:opacity-50"
      >
        <Avatar userId={userId} mediaId={mediaId} handle={handle} sizePx={88} textClassName="text-[32px] font-semibold" /><span className="absolute -bottom-0.5 -right-0.5 flex size-[30px] items-center justify-center rounded-circle border-2 border-surface bg-text text-white"><Icon name="camera" size={15}/></span>
      </button>
      </>}
      <input ref={galleryRef} type="file" accept="image/*" className="hidden" onChange={onPick} />
      <input ref={cameraRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={onPick} />
      <Sheet open={menu} onClose={()=>{if(!busy){setError('');setMenu(false);}}} label={t('picture')} hideClose modal panelStyle={{paddingTop:12,paddingBottom:34}}>
       <h2 className="text-sheet-head">{t('picture')}</h2>
       <div className="my-1 flex justify-center"><Avatar userId={userId} mediaId={mediaId} handle={handle} sizePx={96} textClassName="text-[32px] font-semibold"/></div>
       {error?<><p role="alert" className="rounded-field bg-accent/10 px-[14px] py-3 text-[14px] text-accent-deep">{error}</p><Button disabled={busy||!ready} onClick={()=>void retry.current?.()}>{t('tryAgain')}</Button></>:<div className="flex flex-col">
        <button type="button" disabled={busy||!ready} className="flex min-h-[61px] items-center gap-4 border-b border-hairline text-left text-[15px] font-semibold" onClick={()=>cameraRef.current?.click()}><Icon name="camera" size={20}/>{t('takePhoto')}</button>
        <button type="button" disabled={busy||!ready} className="flex min-h-[61px] items-center gap-4 border-b border-hairline text-left text-[15px] font-semibold" onClick={()=>galleryRef.current?.click()}><Icon name="days" size={20}/>{t('choosePhoto')}</button>
        {mediaId&&<button type="button" disabled={busy||!ready} className="flex min-h-[61px] items-center gap-4 border-b border-hairline text-left text-[15px] font-semibold text-accent-deep" onClick={()=>{retry.current=remove;void remove();}}><Icon name="close" size={20}/>{t('remove')}</button>}
        <p className="pt-4 text-[13px] leading-[1.4]">{ts('profilePhotoNotice')}</p></div>}
      </Sheet>
    </>
  );
}
