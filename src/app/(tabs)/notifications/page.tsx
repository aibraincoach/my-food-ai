import {connection} from 'next/server';
import {redirect} from 'next/navigation';
import Link from 'next/link';
import {getTranslations} from 'next-intl/server';
import {createClient} from '@/lib/supabase/server';
import Avatar from '@/components/Avatar';
import {Icon} from '@/components/ui/Icon';
import SocialHeader from '@/components/social/SocialHeader';
import type {SocialConnection} from '@/components/social/SocialSettings';
export default async function NotificationsPage(){
 await connection();const db=await createClient(),{data:{user}}=await db.auth.getUser();if(!user)redirect('/welcome');
 const t=await getTranslations('social'),result=await db.rpc('social_connections');if(result.error)throw Error(t('loadFailed'));
 const pending=(result.data as SocialConnection[]).filter(row=>row.direction==='incoming'&&row.status==='pending');
 return <main><SocialHeader title={t('notifications')}/><Link href="/notifications/requests" className="mx-screen-x flex min-h-[80px] items-center gap-3 border-b border-hairline"><span className="relative h-11 w-14 shrink-0">{pending.slice(0,2).map((person,i)=><span key={person.handle} className={'absolute top-0 rounded-circle ring-2 ring-surface '+(i?'left-5':'left-0')}><Avatar handle={person.handle} publicUrl={person.avatar_url} sizePx={36}/></span>)}</span><div className="min-w-0 flex-1"><p className="text-[14px] font-semibold">{t('requests')}</p><p className="mt-1 text-[12px] text-muted">{t('pendingCount',{count:pending.length})}</p></div>{pending.length>0&&<span className="flex size-6 items-center justify-center rounded-circle bg-accent text-[12px] font-semibold text-white">{pending.length}</span>}<Icon name="chevron-right" size={20}/></Link></main>;
}
