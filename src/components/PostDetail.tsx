import MealStatistics from '@/components/social/MealStatistics';
import {abortSignals} from '@/lib/cancellation';
import {getTranslations} from 'next-intl/server';
import {randomUUID} from 'node:crypto';
import {Suspense} from 'react';
import {DetailSecondaryProvider,DetailSecondaryValue,DetailSecondaryStatus,DetailAttribution} from '@/components/DetailSecondary';
import{detailReadinessSnapshot}from'@/lib/posts/detail-readiness';
import DetailRefreshOwner from '@/components/DetailRefreshOwner';
import {readPostComments} from '@/lib/posts/timeline';
import {connection} from 'next/server';
import {cookies,headers} from 'next/headers';
import {validZone} from '@/lib/posts/days';
import LocalTimeZone from '@/components/LocalTimeZone';
import {notFound,redirect} from 'next/navigation';
import {createClient} from '@/lib/supabase/server';
import {verifiedUserId} from '@/lib/auth/verified-user';
import {getPostDetailCore,getPostDetailSecondary,isUuid} from '@/lib/posts/items';
import OutlineOverlay from '@/components/OutlineOverlay';
import MealReactions from '@/components/social/MealReactions';
import MealReplies from '@/components/social/MealReplies';
import PostActions from '@/components/PostActions';
import Thread from '@/components/Thread';
import PostDetailHeader from '@/components/PostDetailHeader';
import MealVisibilityControl from '@/components/social/MealVisibilityControl';
import MealMapControl from '@/components/map/MealMapControl';
import MealVenueSection from '@/components/places/MealVenueSection';
import {mealVenueFromRow} from '@/lib/venues/validation';
import type {PostPresentation} from '@/lib/posts/summary-line';
export default async function PostDetail({id,desktopModal=false}:{id:string;desktopModal?:boolean}) {
 await connection();const supabase=await createClient(abortSignals.timeout(8000));
 const verifiedId=await verifiedUserId();
 const user=verifiedId?null:(await supabase.auth.getUser()).data.user;
 const userId=verifiedId??user?.id;if(!userId)redirect('/welcome');
 if(!isUuid(id))notFound();
 const cookieZone=(await cookies()).get("time-zone")?.value;const zone=validZone(cookieZone);
 const detail=await getPostDetailCore(supabase,id,zone,userId);if(!detail){if((await headers()).get('rsc')==='1')redirect('/');notFound();}const card=detail.card;
 const owner=detail.post.user_id===userId;
 const secondary=getPostDetailSecondary(supabase,detail,zone,undefined,userId);
 const ready=detail.post.status==='ready';
 const [comments,replyViewer,locationRow,replyMediaIds,mealVenueRow]=await Promise.all([
  owner?readPostComments(supabase,id).catch(()=>null):null,
  ready?user??supabase.auth.getUser().then(result=>result.data.user):null,
  owner?supabase.from('post_locations').select('post_id').eq('post_id',id).maybeSingle():Promise.resolve(null),
  ready?Promise.resolve(supabase.rpc('read_meal_reply_media_ids',{p_post_id:id})).then(result=>Array.isArray(result.data)?result.data.filter((value:unknown):value is string=>typeof value==='string'):[]).catch(()=>[] as string[]):Promise.resolve([] as string[]),
  owner?Promise.resolve(supabase.rpc('meal_venue',{p_post:id})).catch(()=>null):Promise.resolve(null),
 ]);
 const hasLocation=Boolean(locationRow&&!locationRow.error&&locationRow.data);
 const mealVenueRaw=owner&&!mealVenueRow?.error?mealVenueRow?.data:null;
 const mealVenueRow0=Array.isArray(mealVenueRaw)?mealVenueRaw[0]:mealVenueRaw;
 const mealVenueInitial=mealVenueRow0&&typeof mealVenueRow0==='object'
  ? mealVenueFromRow(mealVenueRow0 as Record<string,unknown>)
  : null;
 const group=detail.group?{groupId:detail.group.groupId,postIds:detail.group.postIds}:undefined;
 const eatenAt=detail.group?.eatenAt??detail.post.eaten_at;
 const caption=detail.group?.caption??detail.post.caption;
 const row=card as PostPresentation|null;
 // A failed meal's foods and nutrition are incomplete or absent, so it offers no scaling.
 const showServings=detail.post.status!=='failed';
 const author={userId:detail.post.user_id,handle:(card as {handle?:string}|null)?.handle??'',avatarMediaId:(card as {avatar_media_id?:string|null}|null)?.avatar_media_id??null};
 const header=<PostDetailHeader owner={owner} author={author} post={card??undefined} readOnly={true} status={detail.post.status} postId={id} caption={caption} eatenAt={eatenAt} gtin={row?.gtin} saved={Boolean(row?.saved_meal_id)} servings={Number(detail.post.servings)} servingsWait={detail.post.analysis_initialized_at==null} showServings={showServings} group={group}/>;
 const photoOrder=detail.slides.filter(slide=>slide.kind==='photo'&&slide.id).map(slide=>slide.id!);
 const commentedPhotoIds=[...new Set([
  ...(comments??[]).map(row=>(row as {media_id?:string|null}).media_id).filter((value):value is string=>typeof value==='string'),
  ...replyMediaIds,
 ])];
 const thread=<Thread initialComments={comments??[]} commentsError={comments===null} status={detail.post.status} initialized={detail.post.analysis_initialized_at!=null} failReason={detail.post.fail_reason??null} fingerprint={card?.analysisFingerprint??null} photoOrder={photoOrder} mealOwner={owner} desktopActions={desktopModal&&owner?<PostActions detail owner status={detail.post.status} postId={id} modelCommentId={card?.modelCommentId??null} fingerprint={card?.analysisFingerprint??null} drink={true} saved={Boolean(row?.saved_meal_id)}/>:undefined} sourcePostId={detail.post.source_post_id} key={`thread:${id}`} postId={id} readOnly={!owner}/>;
 const signedIn=replyViewer?.id===userId&&!replyViewer.is_anonymous;
 const engagement=owner&&signedIn&&card?.like_count!==undefined&&card.comment_count!==undefined
  ? <div className="px-inset"><MealReactions postId={id} owner signedIn likes={card.like_count} comments={card.comment_count} commentsHref="#meal-comments"/></div>
  : undefined;
 const token=randomUUID();
 return <DetailRefreshOwner key={id} postId={id} snapshot={detailReadinessSnapshot(detail.post as unknown as Record<string,unknown>)} desktopModal={desktopModal}><DetailSecondaryProvider key={id} token={token}><div data-post-detail={id}>
  <span hidden data-post-detail-ready={id}/>
  <LocalTimeZone zone={zone} explicit={Boolean(cookieZone)}/>
  {!desktopModal&&header}
  {/* These rows are there from the start, so the photo under them stays where it is when the numbers arrive. */}
  {owner&&detail.post.visibility!=='everyone'&&<MealVisibilityControl key={`visibility:${id}`} postId={id} visibility={detail.post.visibility} shareRestricted/>}
  {owner&&<MealMapControl key={`map:${id}`} postId={id} showOnMap={Boolean((detail.post as {show_on_map?:boolean}).show_on_map)} hasLocation={hasLocation} visibility={detail.post.visibility}/>}
  {mealVenueInitial&&<MealVenueSection key={`venue:${id}:${mealVenueInitial.place_id ?? ''}:${mealVenueInitial.lat ?? ''}:${mealVenueInitial.lng ?? ''}`} postId={id} initial={mealVenueInitial} waiting={!ready}/>}
  {card?.shared_by_link&&<SharedLinkNotice/>}
  <DetailSecondaryStatus/>
  <OutlineOverlay owner={owner} failReason={detail.post.fail_reason??null} createdAt={detail.post.created_at} needsInput={(detail.post as {needs_input?:unknown}).needs_input??null} question={(detail.post as {question?:string|null}).question??null} refusedPhotos={card?.refusedPhotos??[]} author={author} engagement={engagement} desktopModal={desktopModal} desktopHeader={header} desktopThread={owner?thread:undefined} slides={detail.slides} commentedPhotoIds={commentedPhotoIds} key={`overlay:${id}`} initialized={detail.post.analysis_initialized_at!=null} readOnly={true} postId={id} caption={caption} eatenAt={eatenAt} status={detail.post.status} photo={detail.photo} items={detail.items} cardData={detail.cardData} initialDrink={null} modelCommentId={card?.modelCommentId??null} fingerprint={card?.analysisFingerprint??null} saved={Boolean(row?.saved_meal_id)}>
   <DetailAttribution identification={detail.identification}/>
  </OutlineOverlay>
  {owner&&signedIn&&detail.post.status==='ready'&&<MealStatistics postId={id} privateMeal={detail.post.visibility==='only_me'}/>}
  {owner&&!desktopModal&&thread}
  {signedIn&&<MealReplies postId={id} signedIn photoOrder={photoOrder}/>}
 </div><Suspense fallback={null}><SecondaryStream token={token} value={secondary}/></Suspense></DetailSecondaryProvider></DetailRefreshOwner>;
}

async function SecondaryStream({token,value}:{token:string;value:ReturnType<typeof getPostDetailSecondary>}){
 return <DetailSecondaryValue token={token} data={await value}/>;
}

async function SharedLinkNotice(){const t=await getTranslations('post.share');return <p className="px-inset text-detail text-muted">{t('sharedByLink')}</p>;}
