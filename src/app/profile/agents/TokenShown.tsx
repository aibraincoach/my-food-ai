'use client';
import {SITE_URL} from '@/lib/brand';
import {formatDate} from '@/i18n/format';
import {Icon} from '@/components/ui/Icon';
import {useLocale,useTranslations} from 'next-intl';
import {useDesktop} from '@/lib/ui/use-desktop';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {flushSync} from 'react-dom';
import { TopBar } from '@/components/ui/TopBar';
import { Button } from '@/components/ui/Button';

import { Sheet } from '@/components/ui/Sheet';
export default function TokenShown({token,mode,access_kind,expires_at,onLeave}:{onLeave:()=>void;token:string;name:string;mode:'read_only'|'read_write';access_kind:'token'|'link';expires_at:string|null}) {
  const t=useTranslations('agents'),locale=useLocale(),isLink=access_kind==='link',secret=isLink?SITE_URL+'/mcp/k/'+encodeURIComponent(token):token;
  const expiry=expires_at?formatDate(locale,new Date(expires_at),'UTC',{month:'short',day:'numeric'}):'';
  const desktop=useDesktop();
  const router = useRouter();
  const [copied, setCopied] = useState(false);
  const [copyLabel, setCopyLabel] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [error, setError] = useState('');
  const mayLeave = useRef(false);
  const destination = useRef('/profile/agents');
  const timeout = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const secretField = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const field = secretField.current;
    return () => {
      if (!field) return;
      field.value = ''; field.defaultValue = ''; field.textContent = ''; field.removeAttribute('value');
    };
  }, []);
  useEffect(() => {
    const discard = () => { flushSync(onLeave); };
    // Link navigation stays ordinary. Token navigation keeps its existing
    // uncopied warning; accepted navigation retires the parent's raw state.
    if (!isLink) history.pushState({ ...history.state, agentTokenGuard: true }, '', location.href);
    const pop = () => {
      if (isLink || mayLeave.current) { discard(); return; }
      history.pushState({ ...history.state, agentTokenGuard: true }, '', location.href);
      destination.current = '/profile/agents'; setLeaving(true);
    };
    const unload = (event: BeforeUnloadEvent) => { if (!mayLeave.current) { event.preventDefault(); event.returnValue = ''; } };
    const click = (event: MouseEvent) => {
      const link = (event.target as Element | null)?.closest('a[href]');
      if (link instanceof HTMLAnchorElement && link.target !== '_blank' && link.href !== location.href) {
        if (isLink || mayLeave.current) {
          if (event.button > 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || link.hasAttribute('download')) return;
          discard(); return;
        }
        event.preventDefault(); destination.current = link.href; setLeaving(true);
      }
    };
    window.addEventListener('popstate', pop); window.addEventListener('pagehide', discard); document.addEventListener('click', click, true);
    if (!isLink) window.addEventListener('beforeunload', unload);
    return () => { window.removeEventListener('popstate', pop); window.removeEventListener('pagehide', discard); if (!isLink) window.removeEventListener('beforeunload', unload); document.removeEventListener('click', click, true); clearTimeout(timeout.current); };
  }, [isLink,onLeave]);
  const leave = () => { mayLeave.current = true; flushSync(onLeave); router.replace(destination.current); };
  return <main className="mx-auto flex min-h-dvh w-full max-w-phone flex-col bg-surface text-text desktop:my-8 desktop:min-h-[640px] desktop:max-w-[480px] desktop:rounded-[24px] desktop:border desktop:border-line desktop:shadow-lg">
    <TopBar title={<h1>{t(isLink?'linkCreated':'tokenCreated')}</h1>} left={<button type="button" aria-label={t('leave')} className="flex h-tap w-tap items-center" onClick={()=>isLink ? leave() : setLeaving(true)}><Icon name="back" size={22}/></button>} right={<span className="w-tap"/>}/>
    <div className="flex flex-col gap-4 px-screen-x pt-7">
      {isLink?<div className="rounded-[14px] border border-text p-3 text-[14px] leading-[1.5]"><p className="font-semibold">{t('linkPrivacy')}</p><p className="mt-2">{t('linkExpires',{date:expiry})}</p></div>:<><p className="text-[15px] leading-[1.5] text-text">{t('copyInstruction')}</p><span className="w-fit rounded-md bg-field px-2 py-1 text-[12px]">{t(mode==='read_only'?'kindReadOnly':'kindReadWrite')}</span></>}
      <div className="flex flex-col gap-4">
      <textarea ref={secretField} rows={isLink?3:2} aria-label={t(isLink?'copyLink':'agentToken')} readOnly onCopy={event => {
        const { selectionStart, selectionEnd } = event.currentTarget;
        if (!isLink && (selectionStart !== 0 || selectionEnd !== secret.length)) return;
        setCopied(true);
        mayLeave.current = true;
      }} value={secret} className="min-h-[48px] min-w-0 resize-none rounded-[14px] border-0 bg-field p-3 font-mono text-[15px] leading-[1.5] outline-none" onFocus={event => event.currentTarget.select()} />
      {isLink&&<p className="text-[14px] leading-[1.5]">{t('linkInstruction')}</p>}
      <Button style={{ height: 44 }} onClick={async () => { try { await navigator.clipboard.writeText(secret); setCopied(true); mayLeave.current = true; setCopyLabel(true); clearTimeout(timeout.current); timeout.current = setTimeout(() => setCopyLabel(false), 2000); } catch { setError(t(isLink?'connectionCopyFailed':'copyFailed')); } }}><span className="flex items-center justify-center gap-2"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/></svg>{copyLabel ? t('copied') : t(isLink?'copyLink':'copyToken')}</span></Button>
      </div>
      {error && <p role="alert" className="text-meta text-muted">{error}</p>}

    </div>
    <div className="mt-auto px-inset pt-6 pb-[calc(34px+env(safe-area-inset-bottom))]"><Button variant="secondary" style={{ borderColor: 'var(--color-text)', borderWidth: 1.5, height: 50, borderRadius: 14 }} onClick={() => isLink || copied ? leave() : setLeaving(true)}>{t('done')}</Button><p className="mt-4 text-center text-[13px] font-semibold">{t(isLink?'noLinkAgain':'noTokenAgain')}</p></div>
    {!isLink&&<Sheet hideClose panelStyle={{ maxWidth: desktop ? 480 : undefined, gap: 14, paddingTop: 10, paddingBottom: 'calc(40px + env(safe-area-inset-bottom))' }} open={leaving} onClose={() => setLeaving(false)} label={t('noTokenAgain')}>
      <h2 className="text-sheet-head">{t('noTokenAgain')}</h2>
      <Button onClick={leave}>{t('leave')}</Button><Button variant="secondary" onClick={() => setLeaving(false)}>{t('stay')}</Button>
    </Sheet>}
  </main>;
}
