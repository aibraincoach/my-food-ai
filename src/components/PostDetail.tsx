import{detailReadinessSnapshot}from'@/lib/posts/detail-readiness';
import DetailRefreshOwner from '@/components/DetailRefreshOwner';
import {readPostComments} from '@/lib/posts/timeline';
import {getTranslations} from 'next-intl/server';
import {connection} from 'next/server';
import {cookies,headers} from 'next/headers';
import {validZone} from '@/lib/posts/days';
import LocalTimeZone from '@/components/LocalTimeZone';
import {notFound,redirect} from 'next/navigation';
import {createClient} from '@/lib/supabase/server';
import {verifiedUserId} from '@/lib/auth/verified-user';
import {getPostDetail,isUuid} from '@/lib/posts/items';
import OutlineOverlay from '@/components/OutlineOverlay';
import PostActions from '@/components/PostActions';
import Thread from '@/components/Thread';
import PostDetailHeader from '@/components/PostDetailHeader';
import type {PostPresentation} from '@/lib/posts/summary-line';
export default async function PostDetail({id,desktopModal=false}:{id:string;desktopModal?:boolean}) {
 await connection();const supabase=await createClient(AbortSignal.timeout(8000));const userId=await verifiedUserId()??(await supabase.auth.getUser()).data.user?.id;if(!userId)redirect('/welcome');
 if(!isUuid(id))notFound();
 const cookieZone=(await cookies()).get("time-zone")?.value;const zone=validZone(cookieZone);
 const t=await getTranslations('post');
 const [detail,comments]=await Promise.all([getPostDetail(supabase,id,zone),readPostComments(supabase,id).catch(()=>null)]);if(!detail){if((await headers()).get('rsc')==='1')redirect('/');notFound();}const card=detail.card;
 const row=card as PostPresentation|null;
 // A failed meal's foods and nutrition are incomplete or absent, so it offers no scaling.
 const showServings=detail.post.analysis_initialized_at!=null&&!detail.isDrink&&detail.post.status!=='failed';
 const header=<PostDetailHeader post={card??undefined} readOnly={detail.isDrink} status={detail.post.status} postId={id} caption={detail.post.caption} eatenAt={detail.post.eaten_at} gtin={row?.gtin} saved={Boolean(row?.saved_meal_id)} servings={Number(detail.post.servings)} showServings={showServings}/>;
 const thread=<Thread initialComments={comments??[]} commentsError={comments===null} status={detail.post.status} initialized={detail.post.analysis_initialized_at!=null} failReason={detail.post.fail_reason??null} fingerprint={card?.analysisFingerprint??null} desktopActions={desktopModal?<PostActions detail status={detail.post.status} postId={id} modelCommentId={card?.modelCommentId??null} fingerprint={card?.analysisFingerprint??null} drink={detail.isDrink} saved={Boolean(row?.saved_meal_id)}/>:undefined} sourcePostId={detail.post.source_post_id} key={id} postId={id} readOnly={detail.isDrink}/>;
 return <DetailRefreshOwner key={id} postId={id} snapshot={detailReadinessSnapshot(detail.post as unknown as Record<string,unknown>)} desktopModal={desktopModal}><div data-post-detail={id}>
  <span hidden data-post-detail-ready={id}/>
  <LocalTimeZone zone={zone} explicit={Boolean(cookieZone)}/>
  {!desktopModal&&header}
  <OutlineOverlay desktopModal={desktopModal} desktopHeader={header} desktopThread={thread} slides={detail.slides} key={id} initialized={detail.post.analysis_initialized_at!=null} readOnly={detail.isDrink} postId={id} caption={detail.post.caption} eatenAt={detail.post.eaten_at} status={detail.post.status} photo={detail.photo} items={detail.items} cardData={detail.cardData} initialDrink={detail.drink} modelCommentId={card?.modelCommentId??null} fingerprint={card?.analysisFingerprint??null} saved={Boolean(row?.saved_meal_id)}>
   {detail.identification?.model?<p className="px-inset text-[12px] text-muted">{detail.identification.host==='baseten'?t('identifiedOpen',{model:detail.identification.model}):detail.openFallback?t('identifiedFallback'):t('identifiedDefault')}</p>:null}
  </OutlineOverlay>
  {!desktopModal&&thread}
 </div></DetailRefreshOwner>;
}
