'use client';
import {useLocale,useTranslations} from 'next-intl';
import {formatDate} from '@/i18n/format';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useDeviceTimeZone } from '@/components/LocalTime';
import { Icon } from '@/components/ui/Icon';
import { TopBar } from '@/components/ui/TopBar';

import RevokeSheet from './RevokeSheet';
export type AgentListToken = { id: string; name: string; token_last4: string; created_at: string; last_used_at: string | null; revoked_at: string | null;mode:'read_only'|'read_write'|'read_add';access_kind:'token'|'link'|'oauth';expires_at:string|null };
export type AgentActivity = { id: string; token_id: string; action: string; post_id: string | null; caption: string | null; meal_count: number | null; created_at: string };
export default function AgentList({ tokens,asOf }: { tokens: AgentListToken[];asOf:string }) {
  const t=useTranslations('agents'),locale=useLocale();
  const router = useRouter(); const [selected, setSelected] = useState<AgentListToken | null>(null); const [toast, setToast] = useState(false); const zone=useDeviceTimeZone(),local = Boolean(zone);
  useEffect(() => { if (toast) { const timer = setTimeout(() => setToast(false), 3000); return () => clearTimeout(timer); } }, [toast]);
  const stamp = (value: string, withTime = false) => {
    if (!local) return '';
    const date = new Date(value), today = date.toDateString() === new Date(asOf).toDateString();
    const day = today && withTime ? t('todayLower') : formatDate(locale,date,zone!,{month:'short',day:'numeric'});
    return withTime?t('stampWithTime',{date:day,time:formatDate(locale,date,zone!,{hour:'numeric',minute:'2-digit'})}):day;
  };
  return <main className="mx-auto flex min-h-dvh w-full max-w-phone flex-col bg-surface text-text desktop:my-8 desktop:min-h-[640px] desktop:max-w-[480px] desktop:rounded-[24px] desktop:border desktop:border-line desktop:shadow-lg">
    <TopBar title={<h1>{t('title')}</h1>} left={<Link href="/profile" className="flex h-tap items-center text-[15px]"><Icon name="back" size={22}/>{t('profile')}</Link>} right={<span className="w-[70px]"/>} />
    <div className="flex flex-col gap-5 px-inset pt-3 pb-8">
      <div><p className="mb-2 text-[14px]">{t('connectHint')}</p><Link href="/profile/agents/new" className="flex h-[48px] items-center justify-center rounded-[14px] bg-text px-4 text-[15px] font-semibold text-surface">{t('connect')}</Link></div>
      <div>{tokens.map(token=><button key={token.id} type="button" onClick={()=>!token.revoked_at&&setSelected(token)} disabled={Boolean(token.revoked_at)} className={`flex min-h-[112px] w-full items-center justify-between gap-3 border-b border-hairline py-3 text-left ${token.revoked_at?'text-muted':''}`}>
        <span className="flex min-w-0 flex-col gap-1"><strong className="break-words text-[16px] font-semibold">{token.name}</strong><span className="w-fit rounded-md bg-field px-2 py-1 text-[12px]">{t(token.access_kind==='link'?'kindLink':token.access_kind==='oauth'?'kindOAuth':token.mode==='read_only'?'kindReadOnly':'kindReadWrite')}</span>
        <span className="text-[12px] text-muted">{/* An OAuth access token rotates hourly, so its tail would change and tell the person nothing (planner 01:26Z). */}
        {token.access_kind==='oauth'?t('connectedDateStamp',{date:stamp(token.created_at)}):t(token.access_kind==='link'?'createdLinkStamp':'connectedStamp',{date:stamp(token.created_at),last4:token.token_last4})}</span>
        {token.access_kind==='link'&&token.expires_at?<span className="text-[12px] text-muted">{t(Date.parse(token.expires_at)<=Date.parse(asOf)?'expiredStamp':'expiresStamp',{date:stamp(token.expires_at)})}</span>:token.last_used_at?<span className="text-[12px] text-muted">{t('lastUsed',{date:stamp(token.last_used_at,true)})}</span>:null}
        {token.revoked_at&&<span className="text-[12px] text-muted">{t('revoked',{date:stamp(token.revoked_at,true)})}</span>}</span><Icon name="chevron-right" size={18}/>
      </button>)}</div>
    </div>
    {selected && <RevokeSheet id={selected.id} name={selected.name} isLink={selected.access_kind==='link'} open onClose={() => setSelected(null)} onRevoked={() => { setToast(selected.access_kind!=='link'); setSelected(null); router.refresh(); }} />}
    {toast && <div role="status" className="fixed inset-x-6 bottom-6 mx-auto flex h-[52px] max-w-phone items-center justify-center rounded-[14px] bg-text text-surface">{t('tokenRevoked')}</div>}
  </main>;
}
