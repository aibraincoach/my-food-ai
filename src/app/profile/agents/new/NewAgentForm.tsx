'use client';
import {useApiFailureText} from '@/i18n/api-error-text';
import {useTranslations} from 'next-intl';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Icon } from '@/components/ui/Icon';
import { TopBar } from '@/components/ui/TopBar';
import { Field } from '@/components/ui/Field';
import { Button } from '@/components/ui/Button';
import { createTokenAction } from '../actions';
import type {AgentMode,AgentAccessKind} from '@/lib/agents/tokens';
import TokenShown from '../TokenShown';
export default function NewAgentForm() {
  const apiError=useApiFailureText();
 const t=useTranslations('agents');
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => { const input = form.current?.querySelector('input'); input?.focus(); input?.select(); }, []);
  const [name, setName] = useState(()=>t('defaultName'));
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [kind,setKind]=useState<'read_write'|'read_only'|'link'>('read_write');
  const [created, setCreated] = useState<{token:string;name:string;mode:AgentMode;access_kind:'token'|'link';expires_at:string|null}|null>(null);
  const discardCreated = useCallback(() => setCreated(null), []);
  if (created) return <TokenShown {...created} onLeave={discardCreated} />;
  return <main className="mx-auto flex min-h-dvh w-full max-w-phone flex-col bg-surface text-text desktop:my-8 desktop:min-h-[640px] desktop:max-w-[480px] desktop:rounded-[24px] desktop:border desktop:border-line desktop:shadow-lg">
    <TopBar title={<h1>{t('connect')}</h1>} left={<Link href="/profile/agents" className="flex h-tap items-center text-[15px]"><Icon name="back" size={22}/>{t('profile')}</Link>} right={<span className="w-[70px]"/>} />
    <form ref={form} className="flex flex-1 flex-col" onSubmit={async event => {
      event.preventDefault(); if (pending || !name.trim()) return; setPending(true); setError('');
      try { const result = await createTokenAction(name,kind==='read_write'?'read_write':'read_only',kind==='link'?'link':'token'); if ('message_code' in result) setError(apiError(result,"route_e9844fc0e758")); else setCreated({...result,access_kind:result.access_kind==='link'?'link':'token'}); }
      catch { setError(t('createFailed')); } finally { setPending(false); }
    }}>
      <div className="flex flex-col gap-[22px] px-screen-x pt-5">
      <p className="text-[15px] leading-[1.5] text-text">{t('newExplanation')}</p>
      <div className="flex flex-col gap-2"><label htmlFor="agent-name" className="text-[13px] font-semibold">{t('name')}</label><Field id="agent-name" className="[&>div]:focus-within:border-[1.5px] [&>div]:focus-within:border-text" value={name} maxLength={40} autoFocus onFocus={event => event.currentTarget.select()} onChange={event => setName(event.target.value)} />
        <p className="text-[12px] leading-[1.5] text-muted">{t('nameHint')}</p></div>
      <fieldset className="min-w-0 border-0 p-0" aria-label={t('connect')}>
        {(['read_write','read_only','link'] as const).map(value=><label key={value} className="flex min-h-[88px] cursor-pointer items-center gap-3 border-b border-hairline py-4">
          <input type="radio" name="access-kind" value={value} checked={kind===value} onChange={()=>setKind(value)} className="h-5 w-5 shrink-0 accent-text"/>
          <span className="min-w-0"><strong className="block text-[15px] font-semibold">{t(value==='read_write'?'kindReadWrite':value==='read_only'?'kindReadOnly':'kindLink')}</strong><span className="block text-[14px] leading-[1.4]">{t(value==='read_write'?'readWriteDescription':value==='read_only'?'readOnlyDescription':'linkDescription')}</span></span>
        </label>)}
      </fieldset>
      {kind==='link'?<p className="rounded-[14px] bg-field p-3 text-[14px]">{t('linkWarning')}</p>:<div className="text-[14px] leading-[1.5]"><p>{t('tokenCan')}</p><ul className="list-inside list-disc">{(kind==='read_write'?['canPost','canRead','canCorrect','cannotAccount'] as const:['canRead','cannotAccount'] as const).map(key=><li key={key}>{t(key)}</li>)}</ul></div>}
      {error && <p role="alert" className="text-detail">{error}</p>}
      </div>
      <div className="mt-auto px-inset pt-6 pb-[calc(34px+env(safe-area-inset-bottom))]"><Button style={{ height: 50, borderRadius: 14 }} type="submit" disabled={pending || !name.trim()}>{pending ? t('creatingToken') : t(kind==='link'?'createLink':'createToken')}</Button></div>
    </form>
  </main>;
}
