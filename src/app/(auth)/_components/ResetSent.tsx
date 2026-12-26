'use client';
import {useSyncExternalStore} from 'react';
import {useTranslations} from 'next-intl';
import {typedEmail} from '@/lib/auth/typed-email';
const never=()=>()=>{};
/** The address comes from this tab, not from the server: the server's answer is the same whether or not an account exists. */
export function ResetSent(){
 const t=useTranslations('auth'),email=useSyncExternalStore(never,typedEmail,()=>'');
 return <p className="phrases text-[15px] leading-[1.5]">{email?t.rich('resetSentTo',{email,b:chunks=><b className="font-semibold [overflow-wrap:anywhere]">{chunks}</b>}):t('resetSent')}</p>;
}
