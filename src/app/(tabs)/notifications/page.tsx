import {connection} from 'next/server';
import {redirect} from 'next/navigation';
import Link from 'next/link';
import {getTranslations} from 'next-intl/server';
import {createClient} from '@/lib/supabase/server';
import Avatar from '@/components/Avatar';
import {Icon} from '@/components/ui/Icon';
import MealActivity from '@/components/social/MealActivity';
import {readMealActivity} from '@/lib/social/activity';
import {readSentGroupNotifications} from '@/lib/meal-groups/suggest';
import SocialHeader from '@/components/social/SocialHeader';
import type {SocialConnection} from '@/components/social/SocialSettings';
export default async function NotificationsPage(){
 await connection();const db=await createClient(),{data:{user}}=await db.auth.getUser();if(!user)redirect('/welcome');
 const [t,result,activity,groupQuestions]=await Promise.all([getTranslations('social'),db.rpc('social_connections'),readMealActivity(db).catch(()=>null),readSentGroupNotifications(db).catch(()=>[])]);
 if(result.error)throw Error(t('loadFailed'));
 const images:Record<string,string>={};
 const reportable=new Set<string>();
 const reportLabels:Record<string,string>={};
 if(activity?.length){
   const ids=[...new Set(activity.map(row=>row.post_id))];
   const [{data:photos},{data:owned}]=await Promise.all([
     db.from('post_media').select('id,post_id').in('post_id',ids).eq('kind','photo').order('position').order('id'),
     db.from('posts').select('id,caption').in('id',ids).eq('user_id',user.id).eq('status','ready').is('deleted_at',null),
   ]);
   for(const photo of photos??[])images[photo.post_id]??='/api/media/feed/'+user.id+'/'+photo.post_id+'/'+photo.id+'/sharp-v2-320.webp';
   for(const post of owned??[]){reportable.add(post.id);reportLabels[post.id]=typeof post.caption==='string'&&post.caption.trim()?post.caption.trim():t('reportMealFallback');}
 }
 const pending=(result.data as SocialConnection[]).filter(row=>row.direction==='incoming'&&row.status==='pending');
 return <main><SocialHeader title={t('notifications')}/>{groupQuestions.map(question=><Link key={question.id} href={`/posts/${question.anchorPostId}?mealGroup=1`} className="mx-screen-x flex min-h-[80px] items-center gap-3 border-b border-hairline"><span className="flex size-11 shrink-0 items-center justify-center rounded-circle bg-surface"><Icon name="camera" size={22}/></span><div className="min-w-0 flex-1"><p className="text-[14px] font-semibold">{t('groupQuestion',{count:question.count})}</p></div><Icon name="chevron-right" size={20}/></Link>)}<Link href="/notifications/requests" className="mx-screen-x flex min-h-[80px] items-center gap-3 border-b border-hairline"><span className="relative h-11 w-14 shrink-0">{pending.slice(0,2).map((person,i)=><span key={person.handle} className={'absolute top-0 rounded-circle ring-2 ring-surface '+(i?'left-5':'left-0')}><Avatar handle={person.handle} publicUrl={person.avatar_url} sizePx={36}/></span>)}</span><div className="min-w-0 flex-1"><p className="text-[14px] font-semibold">{t('requests')}</p><p className="mt-1 text-[12px] text-muted">{t('pendingCount',{count:pending.length})}</p></div>{pending.length>0&&<span className="flex size-6 items-center justify-center rounded-circle bg-accent text-[12px] font-semibold text-white">{pending.length}</span>}<Icon name="chevron-right" size={20}/></Link><MealActivity rows={activity} images={images} reportable={reportable} reportLabels={reportLabels}/></main>;
}
