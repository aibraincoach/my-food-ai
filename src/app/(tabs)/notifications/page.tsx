import {connection} from 'next/server';
import {redirect} from 'next/navigation';
import Link from 'next/link';
import Image from 'next/image';
import {getTranslations} from 'next-intl/server';
import {createClient} from '@/lib/supabase/server';
import Avatar from '@/components/Avatar';
import {firstPhotoSources,smallFeedPhotoUrl} from '@/lib/posts/feed-photo-url';
import {Icon} from '@/components/ui/Icon';
import SocialHeader from '@/components/social/SocialHeader';
import type {SocialConnection} from '@/components/social/SocialSettings';
type ReactionActivity = {kind:'like'|'comment'; post_id:string; comment_id:string|null; handle:string; other_count:number; comment_body:string|null; occurred_at:string; photo_id:string|null};

export default async function NotificationsPage(){
 await connection();const db=await createClient(),{data:{user}}=await db.auth.getUser();if(!user)redirect('/welcome');
 const [t,tr,result,reactions]=await Promise.all([getTranslations('social'),getTranslations('mealReactions'),db.rpc('social_connections'),db.rpc('read_my_meal_reaction_bell')]);
 if(result.error)throw Error(t('loadFailed'));
 const activity=(reactions.data??[]) as ReactionActivity[];
 const pending=(result.data as SocialConnection[]).filter(row=>row.direction==='incoming'&&row.status==='pending');
 return <main><SocialHeader title={t('notifications')}/><Link href="/notifications/requests" className="mx-screen-x flex min-h-[80px] items-center gap-3 border-b border-hairline"><span className="relative h-11 w-14 shrink-0">{pending.slice(0,2).map((person,i)=><span key={person.handle} className={'absolute top-0 rounded-circle ring-2 ring-surface '+(i?'left-5':'left-0')}><Avatar handle={person.handle} publicUrl={person.avatar_url} sizePx={36}/></span>)}</span><div className="min-w-0 flex-1"><p className="text-[14px] font-semibold">{t('requests')}</p><p className="mt-1 text-[12px] text-muted">{t('pendingCount',{count:pending.length})}</p></div>{pending.length>0&&<span className="flex size-6 items-center justify-center rounded-circle bg-accent text-[12px] font-semibold text-white">{pending.length}</span>}<Icon name="chevron-right" size={20}/></Link>
  {reactions.error && <p role="alert" className="px-screen-x py-4 text-detail">{t('loadFailed')}</p>}
  {activity.length===0 && pending.length===0 && !reactions.error && <p className="px-screen-x py-8 text-center text-muted">{tr('notificationsEmpty')}</p>}
  {activity.map(entry=>{
    const photo=entry.photo_id?smallFeedPhotoUrl(user.id,entry.post_id,entry.photo_id):null;
    const label=entry.kind==='comment'
      ?tr('commented',{handle:'@'+entry.handle,comment:entry.comment_body??''})
      :entry.other_count>0
        ?tr('groupLiked',{handle:'@'+entry.handle,count:entry.other_count})
        :tr('liked',{handle:'@'+entry.handle});
    return <Link key={entry.comment_id??entry.post_id} href={'/posts/'+entry.post_id+'#meal-comments'} prefetch={false} className="mx-screen-x flex min-h-[80px] items-center gap-3 border-b border-hairline py-3">
      <Avatar handle={entry.handle} sizePx={36}/>
      <span className="min-w-0 flex-1 [overflow-wrap:anywhere] text-detail">{label}</span>
      {photo&&<Image src={firstPhotoSources(photo).src} width={48} height={48} unoptimized alt="" className="size-12 shrink-0 rounded-field object-cover"/>}
    </Link>;
  })}
 </main>;
}
