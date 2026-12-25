"use client";
import MealReactions from '@/components/social/MealReactions';
import {AudienceIcon} from '@/components/social/AudienceSheet';


import {displayAppName,itemAppName} from '@/lib/nutrition/app-name';
import {cardMedia,isSheetDrink} from '@/lib/posts/card-media';
import {useFailureMessages} from '@/i18n/failure-messages';
import {useLocale,useTranslations} from 'next-intl';
import type {Locale} from '@/i18n/locales';
import {formatNumber} from '@/i18n/format';
import {captureFailureText} from '@/lib/posts/capture-failure';
import ExampleMark from '@/components/social/ExampleMark';
import {MealFailed,RefusedPhoto,noticeSecondary,useRetryMeal,useUpdateFailReason} from "@/components/OwnerMealNotices";
import WaitExpectationLines from "@/components/WaitExpectationLines";
import MealWaiting from "@/components/MealWaiting";
import Link from "@/components/DeferredPrefetchLink";
import {uploadManager,type UploadState} from "@/lib/posts/upload-manager";
import {pendingUploadLine} from "@/lib/posts/pending-upload-line";
import {AddedPhotoSlide,UploadMedia,UploadMenu} from "./UploadingPost";
import {useDeviceTimeZone, useLocalDate, useLocalTime} from "@/components/LocalTime";
import {formatLocalTime} from "@/lib/time/local";
import { useEffect, useState, type ReactNode } from "react";
import { rememberPost } from "@/lib/posts/open-frame";
import {hasUnavailableFields, type FeedCardPost, type FeedPost} from "@/lib/posts/feed";
import {summaryLine,type PostPresentation} from "@/lib/posts/summary-line";
import PostActions from "@/components/PostActions";
import EstimateFeedbackRow from "@/components/EstimateFeedbackRow";
import PostCaption from "@/components/PostCaption";
import {usePostHandle,usePostAuthor,AgentAttribution} from "@/components/PostHandle";
import Avatar from "@/components/Avatar";
import { formatConsumed, sumNutrition } from "@/lib/nutrition/totals";
import LiveNutritionCard from "@/components/LiveNutritionCard";
import {CaptionTile,PendingPhoto,SharedNumbersBox} from "@/components/social/SharedNumbers";
import {hasNumbers} from "@/lib/social/shared-numbers";
import { useDrinkCard } from "@/components/useDrinkCard";
import type { DrinkCardData } from "@/lib/intake/hydration";
import Carousel from "@/components/Carousel";
import GroupedFeedMedia from "@/components/GroupedFeedMedia";
import PhotoRail from "@/components/PhotoRail";
import {formatGroupCardMetaLine} from "@/lib/meal-groups/group-display";
import PostMenu from "@/components/PostMenu";


function CaptionCard({ post, drink }: { post: FeedCardPost; drink?: DrinkCardData | null }) {
  return <LiveNutritionCard items={post.items} eatenAt={post.eaten_at} drink={drink} post={post} />;
}

function StatusLine({ post }: { post: FeedCardPost }) {
 const tn=useTranslations('nutrition');
  const t=useTranslations('post'),locale=useLocale() as Locale;
  const retried=()=>window.dispatchEvent(new CustomEvent("post-created",{detail:{id:post.id,post}}));
  const {retrying,error,retry}=useRetryMeal(post.id,retried),why=useUpdateFailReason(post.fail_reason);
  const old=post.previousItems?.length?formatConsumed(sumNutrition(post.previousItems),tn,locale):null;
  if (post.itemsUnavailable && !post.items.length) return <p className="text-detail text-muted" role="status">{t('detailsRetrying')}</p>;
  if (post.status === "failed") return old ? <div className="flex flex-col gap-0.5 text-detail">
    <p className="text-muted">{old}</p>
    <p className="phrases text-[#4A4741]">{why}</p>
    <button type="button" disabled={retrying} onClick={retry} className={noticeSecondary+" mt-1 self-start"}>{retrying?t('retrying'):t('tryAgain')}</button>
    {error&&<p role="alert" className="phrases">{t(error.key)}</p>}
  </div> : <MealFailed postId={post.id} reason={post.fail_reason} photo={post.slides.some(entry=>entry.kind!=='card')} onRetried={retried} onDelete={()=>window.dispatchEvent(new CustomEvent('delete-post',{detail:{id:post.id,post}}))}/>;
  if (post.status === "ready") {
    if (!post.items.length) return <div className="flex flex-col gap-0.5 text-detail">
      <p className="text-muted">{t('noFoodFound')}</p>
      <span className="text-text">{t('addCaption')}</span>
    </div>;
    return <p className="text-detail text-muted">{formatConsumed(sumNutrition(post.items),tn,locale)}</p>;
  }
  if (old || post.answeredBefore) return <div className="flex flex-col gap-0.5" role="status" data-old-numbers>
    {old&&<p className="text-detail text-muted opacity-50">{old}</p>}
    <WaitExpectationLines again="full" postId={post.id} post={post as FeedPost}/>
  </div>;
  return <MealWaiting post={post as FeedPost}/>;
}

export default function PostCard({ post, showDate = false, upload, priority = false, showReactions = false, headerAction, page }: { headerAction?:ReactNode;/** The shared meal page: the photo comes first, and these reactions sit under the poster. */page?:ReactNode;showReactions?:boolean;publicReadOnly?:boolean; priority?: boolean; upload?:UploadState;post: FeedCardPost; analysis?: ReactNode; showDate?: boolean }) {
 const tn=useTranslations('nutrition'),ts=useTranslations('social'),tshare=useTranslations('post.share');
  const tf=useFailureMessages();
 const tc=useTranslations('capture'),t=useTranslations('post'),locale=useLocale() as Locale;
  const shared=Object.hasOwn(post,'sharedAvatarUrl');
  // #2019: another person's meal is shown, liked and answered before it has numbers.
  const numbers=post.sharedNumbers??'ready',counted=!shared||hasNumbers({numbers});
  // Words alone hold the photo's place; my own meal swaps them for its numbers.
  const words=!post.slides.length&&!post.pendingPhotos?.length&&Boolean(post.caption.trim());
  const href=shared?`/social/${post.id}`:`/posts/${post.id}`;
  const record=post as PostPresentation;
  const drink = useDrinkCard(post.id, post.status, post.eaten_at, shared?null:post.drink);
  const author=usePostAuthor(record.user_id?{userId:record.user_id,handle:record.handle??'',avatarMediaId:record.avatar_media_id??null}:null);
  const ownHandle=usePostHandle(record.handle,author.userId?{userId:author.userId,handle:author.handle,avatarMediaId:author.avatarMediaId}:null);
  const handle=shared?post.handle??'':ownHandle;
  useEffect(()=>{if(!shared&&post.created_at)rememberPost({...post,created_at:post.created_at});},[post,shared]);
  const [slide,setSlide]=useState(0);
  const zone=useDeviceTimeZone();
  const localClock=useLocalTime(post.eaten_at);const localDate=useLocalDate(post.eaten_at);
  const formatClock=(value:string,z:string)=>z?formatLocalTime(locale,value,z):'';
  const groupMeta=post.group?.eatenAtMin&&post.group?.eatenAtMax?{
    eatenAtMin:post.group.eatenAtMin,
    eatenAtMax:post.group.eatenAtMax,
    photoCount:post.slides.filter(s=>s.kind!=='card'&&s.url).length,
    kcal:Math.round(sumNutrition(post.items).calories ?? 0),
  }:null;
  const groupedCard=Boolean(groupMeta&&groupMeta.photoCount>=2);
  const groupedMetaLine=groupedCard&&groupMeta&&zone?formatGroupCardMetaLine(groupMeta,locale,zone,(values)=>ts('groupedCardMeta',values),formatClock):null;
  const hasDrink=isSheetDrink(record,drink);
  const media=cardMedia(post,drink,upload);
  const tile=words&&(shared||post.status!=='ready'&&media==='none'&&!hasDrink);
  // The added photo stays in view until the meal's own list has had it once. Removing it later must not bring it back.
  const addedId=upload?.addedMediaId??null;
  const [arrived,setArrived]=useState<string|null>(null);
  if(addedId&&arrived!==addedId&&post.slides?.some(entry=>entry.id===addedId))setArrived(addedId);
  const adding=upload?.attachment&&upload.previewUrl&&media==='photo'&&(!upload.postId||(addedId!==null&&arrived!==addedId))?<AddedPhotoSlide key={upload.operationId} upload={upload}/>:null;
  const slideCount=(groupedCard?(post.status==='ready'&&counted?2:1):post.slides?.length??1)+(adding?1:0);
  const shownSlide=Math.min(slide,Math.max(0,slideCount-1));
  // A photo on its way to an existing meal leaves that meal's own menu, buttons, words and time as they are.
  const unposted=upload&&!upload.postId&&!upload.attachment?upload:undefined;
  const displayRecord = drink ? { ...record, dayHydration: { totalMl: drink.totalMl, drinksMl: drink.drinksMl, foodMl: drink.foodMl, caffeineMg: drink.dayCaffeineMg ?? drink.caffeineMg, ...(drink.dayCaffeineUnknown?{caffeineUnknown:true as const}:{}) } } : record;
  const owner=post.follow_state==='self';
  // A group's photos lie side by side; otherwise the message belongs to the photo in view.
  const photos=post.slides.filter(entry=>entry.kind!=='card'),inView=photos[shownSlide]?.id;
  const refused=shared?[]:photos.flatMap((entry,index)=>entry.id&&post.refusedPhotos?.includes(entry.id)&&(groupedCard||entry.id===inView)?[{id:entry.id,number:photos.length>1?index+1:undefined}]:[]);
  const showEngagement=!unposted&&((!shared&&owner)||showReactions)
    && post.like_count!==undefined&&post.comment_count!==undefined;
  const renderMedia=()=>{
    if(media==='upload'&&upload)return <UploadMedia upload={upload} post={post as FeedPost} onIndexChange={setSlide} nutrition={<CaptionCard post={post} drink={drink}/>}/>;
    if(media==='drink')return <Link href={href} aria-label={t('openDrinkDetails')} className="block"><CaptionCard post={post} drink={drink} /></Link>;
    if(media==='photo'&&groupedCard){
      const ready=post.status==='ready'&&counted;
      const nutrition=ready?<CaptionCard post={post} drink={drink}/>:null;
      return <PhotoRail count={slideCount} index={shownSlide} onIndexChange={setSlide} label={t('mealPhotos')}>
        <div className="aspect-square w-full shrink-0 snap-center"><GroupedFeedMedia readOnly={shared} slides={post.slides} caption={post.caption} postId={post.id} href={href} modelCommentId={post.modelCommentId??null} fingerprint={post.analysisFingerprint??null} priority={priority}/></div>
        {ready?<div className="aspect-square w-full shrink-0 snap-center">{nutrition}</div>:null}
        {adding}
      </PhotoRail>;
    }
    if(media==='photo')return <Carousel adding={adding} readOnly={shared} items={post.items} priority={priority} canAddNotEaten={!shared&&post.status==='ready'&&post.slides.some(s=>s.kind==='photo')} slides={post.slides} caption={post.caption} postId={post.id} href={href} modelCommentId={post.modelCommentId??null} fingerprint={post.analysisFingerprint??null} onIndexChange={setSlide} nutrition={!counted?null:post.status === "ready" ? <CaptionCard post={post} drink={drink} /> : post.status!=='failed'&&post.previousItems?.length ? <div className="opacity-50"><CaptionCard post={{...post,items:post.previousItems}} drink={drink}/></div> : <div className="flex aspect-square items-center justify-center bg-card text-detail text-muted">{t('processing')}</div>} />;
    if(shared&&post.pendingPhotos?.length)return <Link href={href} className="block"><PendingPhoto/></Link>;
    if(tile)return <PhotoRail count={shared&&post.items.length?2:1} index={shownSlide} onIndexChange={setSlide} label={t('openMealDetails')}>
      <Link href={href} aria-label={t('openMealDetails')} className="block w-full shrink-0 snap-center"><CaptionTile caption={post.caption}/></Link>
      {shared&&post.items.length?<div className="w-full shrink-0 snap-center"><CaptionCard post={post} drink={drink}/></div>:null}
    </PhotoRail>;
    return post.status === "ready" && post.items.length ? <Link href={href} aria-label={t('openMealDetails')} className="block"><CaptionCard post={post} drink={drink} /></Link> : null;
  };
  const settled=post.status==='ready'&&post.items.length>0 ? groupedMetaLine ? <Link href={href} className={'text-detail leading-[1.4] text-muted'+(shared?' line-clamp-2':'')}><span>{groupedMetaLine}</span> <span className="text-text">{t('more')}</span></Link> : <Link href={href} className={'text-detail leading-[1.4] text-muted'+(shared?' line-clamp-2':'')}><span>{summaryLine(displayRecord,tn,locale,drink)}</span> <span className="text-text">{t('more')}</span></Link> : <StatusLine post={post}/>;
  const header=<div className="flex min-h-[52px] items-center gap-[10px] px-inset">
      <Avatar handle={handle} publicUrl={shared?post.sharedAvatarUrl:undefined} userId={shared?undefined:author.userId} mediaId={author.avatarMediaId} sizePx={32} textClassName="text-avatar"/>
      <span className="min-w-0 flex-1 [overflow-wrap:anywhere] text-handle"><span data-i18n-stored="handle">{handle}</span>{shared&&post.example&&<> <ExampleMark subject="meal"/></>}<AgentAttribution name={post.agentName}/>{shared&&<span className="ml-2 text-[12px] font-normal text-muted">· {localClock}</span>}</span>
      {shared&&headerAction}
      {!shared&&post.shared_by_link&&<span className="text-label text-muted">{tshare('sharedByLink')}</span>}
      {!shared&&post.visibility&&<span aria-label={ts(`levels.${post.visibility}`)} title={ts(`levels.${post.visibility}`)} className="flex h-6 min-w-8 items-center justify-center rounded-circle bg-card px-2"><AudienceIcon level={post.visibility} size={12}/></span>}
      {!shared&&(unposted?(unposted.state==='failed'&&!unposted.kind?<UploadMenu upload={unposted}/>:<span aria-hidden="true" className="flex size-tap items-center justify-center text-xl">···</span>):<PostMenu visibility={post.status==='ready'?post.visibility:undefined} postId={post.id} groupId={post.group?.id} caption={post.caption} eatenAt={post.eaten_at} gtin={record.gtin} rows={[
        ...(post.status==='ready'&&!hasDrink?[{label:t('addPhoto'),onSelect:()=>window.dispatchEvent(new CustomEvent('open-entry',{detail:{entry:'camera',forPost:post.id,notEaten:false}}))}]:[]),
        {label:t('eatAgain'),onSelect:()=>window.dispatchEvent(new CustomEvent('log-again',{detail:{postId:post.id,post,savedMealId:record.saved_meal_id??null}}))},
        {label:record.saved_meal_id?t('unsave'):t('saveMeal'),disabled:!record.saved_meal_id&&post.status!=='ready',onSelect:()=>window.dispatchEvent(new CustomEvent('save-meal',{detail:{postId:post.id,post,savedMealId:record.saved_meal_id??null}}))},
        {label:t('delete'),muted:true,onSelect:()=>window.dispatchEvent(new CustomEvent('delete-post',{detail:{id:post.id,post}}))},
      ]}/>)}
    </div>;
  return <article className="flex flex-col" data-post-id={post.id} data-post-status={post.status} data-upload-id={upload?.operationId}>
    {page?<>{renderMedia()}{header}{page}</>:<>{header}
    {showEngagement ? <MealReactions postId={post.id} owner={owner} signedIn
      likes={post.like_count} comments={post.comment_count} liked={post.liked_by_me}
      commentsHref={href+'#meal-comments'} media={renderMedia()}/> : renderMedia()}</>}
    {!shared&&unposted?.state!=='failed'&&<div inert={Boolean(unposted)} className={unposted?"pointer-events-none opacity-50":undefined}><PostActions post={post as FeedPost} postId={post.id} modelCommentId={post.modelCommentId??null} fingerprint={post.analysisFingerprint??null} drink={hasDrink} saved={Boolean(record.saved_meal_id)} slides={hasDrink?1:slideCount} index={shownSlide}/></div>}
    <div className={`flex flex-col gap-1 px-inset ${page?'pb-3 ':''}${unposted?.state==='failed'?'pt-3':'pt-[10px]'}`}>
      {refused.map(entry=><RefusedPhoto key={entry.id} number={entry.number} postId={post.id} ready={post.status==='ready'}/>)}
      {!tile&&<PostCaption postId={post.id} handle={handle} caption={unposted?unposted.caption:post.caption}/>}
      {post.status==='ready'&&(post.itemDrinks?.length??0)>=2&&<div className="my-2 flex flex-col divide-y divide-line rounded-[14px] bg-card px-4 py-1" aria-label={t('drinks')}>{post.itemDrinks!.map((row,index)=>{const item=post.items.find(item=>item.id===row.post_item_id);const label=displayAppName(item?itemAppName(item):null,row.label,tn);return <Link key={row.post_item_id??index} href={href} className="flex min-h-tap items-center justify-between gap-3 text-[15px]"><span>{row.caffeineUnknown?t('itemCaffeineUnavailable',{name:label}):label}{row.ml===null?null:<> · {formatNumber(locale,Math.round(row.ml))} ml</>}</span><span className="shrink-0 tabular-nums text-muted">{row.caffeineUnknown?null:row.caffeineMg>0?`${formatNumber(locale,Math.round(row.caffeineMg))} mg`:'—'}</span></Link>;})}</div>}
      {upload&&!upload.postId&&<p className="text-detail text-muted">{captureFailureText(pendingUploadLine(upload),tf)}</p>}
      {unposted?null:shared?<SharedNumbersBox numbers={numbers} tall={Boolean(page)}>{settled}</SharedNumbersBox>:settled}
      {post.status==='ready'&&!hasDrink&&!shared?<EstimateFeedbackRow postId={post.id} modelCommentId={post.modelCommentId??null} fingerprint={post.analysisFingerprint??null} className="mt-1 border-t border-hairline pt-1"/>:null}
      {(upload?.kind||upload?.text)&&!upload.postId&&upload.state==='failed'&&!upload.photoLost&&!upload.previewUrl&&<><p role="alert" className="text-detail text-muted">{captureFailureText(upload.failure,tf)??tc('postServerFailed')}</p><button type="button" onClick={()=>uploadManager.retry(upload.operationId)} className="min-h-tap self-start text-detail text-accent">{t('tryAgain')}</button></>}
      {upload?.kind&&!upload.postId&&upload.state==='failed'&&<button type="button" onClick={()=>{void (upload.kind==='drink'?uploadManager.discardDrink(upload.operationId):upload.kind==='copy'?uploadManager.discardCopy(upload.operationId):uploadManager.discardFood(upload.operationId));}} className="min-h-tap self-start text-detail text-muted">{t('removePendingPost')}</button>}

      {hasUnavailableFields(post) && post.items.length > 0 ? <p className="text-meta text-muted" role="status">{t('detailsRefreshRetrying')}</p> : null}
      <div className="flex items-center justify-between"><time dateTime={post.eaten_at} className="text-meta text-muted">{unposted?(unposted.kind==='copy'?localClock:t('justNow')):showDate ? localDate : localClock}</time>{shared&&numbers==='updating'&&<span role="status" className="text-[12px] leading-none text-muted">{ts('numbersUpdating')}</span>}</div>
    </div>
  </article>;
}
