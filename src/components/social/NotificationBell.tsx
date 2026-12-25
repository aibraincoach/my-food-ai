'use client';
import Link from 'next/link';
import {useSyncExternalStore} from 'react';
import {useTranslations} from 'next-intl';
import {declinedNow} from '@/lib/social/declined-now';
const none:readonly string[]=[];
export default function NotificationBell({waiting}:{waiting:string[]}){
 const t=useTranslations('social'),declined=useSyncExternalStore(declinedNow.subscribe,declinedNow.read,()=>none),count=waiting.filter(handle=>!declined.includes(handle)).length;
 return <Link href="/notifications" aria-label={count?t('notificationLabel',{title:t('notifications'),pending:t('pendingCount',{count})}):t('notifications')} className="relative flex size-tap shrink-0 items-center justify-center text-text"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 17h12l-1.6-2.4V10a4.4 4.4 0 0 0-8.8 0v4.6L6 17Z"/><path d="M10 19.5a2 2 0 0 0 4 0"/></svg>{count>0&&<span className="absolute right-[2px] top-1 flex h-[18px] min-w-[18px] items-center justify-center rounded-circle bg-accent px-[5px] text-[11px] font-bold text-white ring-2 ring-surface">{count}</span>}</Link>;
}
