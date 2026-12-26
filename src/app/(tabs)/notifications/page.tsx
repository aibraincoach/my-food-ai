import {connection} from 'next/server';
import {redirect} from 'next/navigation';
import Link from 'next/link';
import {getTranslations} from 'next-intl/server';
import {createClient} from '@/lib/supabase/server';
import {Icon} from '@/components/ui/Icon';
import MealActivity from '@/components/social/MealActivity';
import {readMealActivity} from '@/lib/social/activity';
import {readSentGroupNotifications} from '@/lib/meal-groups/suggest';
import SocialHeader from '@/components/social/SocialHeader';
import FollowNewsList from '@/components/social/FollowNewsList';
import {readFollowNews} from '@/lib/social/read';
export default async function NotificationsPage(){
 await connection();const db=await createClient(),{data:{user}}=await db.auth.getUser();if(!user)redirect('/welcome');
 const [t,news,activity,groupQuestions]=await Promise.all([getTranslations('social'),readFollowNews(db).catch(()=>null),readMealActivity(db).catch(()=>null),readSentGroupNotifications(db).catch(()=>[])]);
 const images:Record<string,string>={};
 const reportLabels:Record<string,string>={};
 const reportablePostIds=new Set<string>();
 if(activity?.length){
   const ids=[...new Set(activity.map(row=>row.post_id))];
   const [{data:photos},{data:posts},{data:revisions}]=await Promise.all([
     db.from('post_media').select('id,post_id').in('post_id',ids).eq('kind','photo').order('position').order('id'),
     db.from('posts').select('id,caption,status').in('id',ids).is('deleted_at',null),
     db.rpc('feedback_revisions',{p_post_ids:ids}),
   ]);
   const revisionByPost=new Map((revisions??[]).map(entry=>[entry.post_id,entry.revision]));
   for(const photo of photos??[])images[photo.post_id]??='/api/media/feed/'+user.id+'/'+photo.post_id+'/'+photo.id+'/sharp-v2-320.webp';
   for(const post of posts??[]){
     reportLabels[post.id]=typeof post.caption==='string'&&post.caption.trim()?post.caption.trim():t('reportMealFallback');
     if(post.status==='ready'){
       const revision=revisionByPost.get(post.id);
       if(typeof revision?.modelCommentId==='string'&&revision.modelCommentId)reportablePostIds.add(post.id);
     }
   }
 }
 return <main><SocialHeader title={t('notifications')}/>{groupQuestions.map(question=><Link key={question.id} href={`/posts/${question.anchorPostId}?mealGroup=1`} className="mx-screen-x flex min-h-[80px] items-center gap-3 border-b border-hairline"><span className="flex size-11 shrink-0 items-center justify-center rounded-circle bg-surface"><Icon name="camera" size={22}/></span><div className="min-w-0 flex-1"><p className="text-[14px] font-semibold">{t('groupQuestion',{count:question.count})}</p></div><Icon name="chevron-right" size={20}/></Link>)}{news===null?<p role="alert" className="px-screen-x py-3 text-detail text-muted">{t('loadFailed')}</p>:<FollowNewsList key={user.id} viewer={user.id} rows={news}/>}<MealActivity rows={activity} images={images} reportLabels={reportLabels} reportablePostIds={reportablePostIds}/></main>;
}
