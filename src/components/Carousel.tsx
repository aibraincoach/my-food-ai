"use client";
import {DisplayError} from '@/i18n/display-error';
import {useLocale,useTranslations} from 'next-intl';
import type {Locale} from '@/i18n/locales';
import {formatEnergy,formatNumber} from '@/i18n/format';
import {feedPhotoSrcSet,firstPhotoSources,firstPhotoUpgrade,registerFirstPhoto,finishFirstPhoto,FEED_PHOTO_SIZES} from '@/lib/posts/feed-photo-url';
import {useContext,useEffect,useRef,useState,type ReactNode} from 'react';
import Link from '@/components/DeferredPrefetchLink';
import {useRouter} from 'next/navigation';
import DoubleTap from '@/components/DoubleTap';
import {createTapController} from '@/lib/posts/tap';
import {PhotoLikeContext} from '@/components/social/MealReactions';
import {imageIdentity,retainedImageUrl} from '@/lib/media/retained-image';
import {usePhotoRetry} from '@/lib/media/photo-retry';
import {observeNearViewport} from '@/lib/media/near-viewport';
import {useRemovalMenus} from '@/components/useRemovalMenus';
import UndoToast from '@/components/UndoToast';
import type {FeedItem} from '@/lib/posts/feed';
import {toNumber,hasNutrientTrace} from '@/lib/nutrition/totals';
import PhotoRemoval from '@/components/PhotoRemoval';
export type Slide={id?:string;url:string;kind?:'photo'|'card';not_eaten?:boolean;width?:number;height?:number};
export default function Carousel({slides,caption,postId,href,modelCommentId,fingerprint,nutrition,items=[],onIndexChange,canAddNotEaten=false,priority=false,readOnly=false}:{readOnly?:boolean;priority?:boolean;items?:FeedItem[];slides:Slide[];caption:string;postId:string;href?:string;modelCommentId:string|null;fingerprint:string|null;nutrition:ReactNode;onIndexChange?:(index:number)=>void;canAddNotEaten?:boolean}) {
 const t=useTranslations('post'),tm=useTranslations('postMenu'),tn=useTranslations('nutrition'),locale=useLocale() as Locale;
 const menus=useRef<HTMLDivElement>(null);useRemovalMenus(menus);
 const [index,setIndex]=useState(0);const [removed,setRemoved]=useState<string[]>([]),[removing,setRemoving]=useState(false),[error,setError]=useState('');const router=useRouter();
 const [unmarked,setUnmarked]=useState<string[]>([]),[unmarkToast,setUnmarkToast]=useState(0),[unmarking,setUnmarking]=useState(false);
 const pendingUnmark=useRef<{id:string;undo:()=>boolean}|null>(null);
 const replacement=useRef<{id:string;attached:boolean;busy:boolean;attempts:number}|null>(null);
 const wholeKnown=items.length>0&&items.every(item=>(item.calories!=null||hasNutrientTrace(item.micronutrients,1008))&&(!(item.not_eaten_grams??0)||item.not_eaten_calories!=null||hasNutrientTrace(item.micronutrients,1008)));
 const hasTrace=items.some(item=>item.calories==null&&hasNutrientTrace(item.micronutrients,1008));
 const onlyTrace=items.length>0&&items.every(item=>item.calories==null&&hasNutrientTrace(item.micronutrients,1008)&&item.not_eaten_calories==null);
 const whole=wholeKnown?onlyTrace?tn('trace'):`${formatEnergy(locale,items.reduce((sum,item)=>sum+toNumber(item.calories)+toNumber(item.not_eaten_calories),0))} kcal`+(hasTrace?(locale==='ja'?'':' ')+tn('includesTraceAmounts'):''):t('nutritionUnavailable');
 const unmark=(mediaId:string)=>{
  if(pendingUnmark.current||removing)return;
  setError('');setUnmarking(true);setUnmarked(old=>[...old,mediaId]);setUnmarkToast(value=>value+1);
  let settled=false;
  const flush=(keepalive=false)=>{
   if(settled)return;settled=true;clearTimeout(timer);window.removeEventListener('pagehide',leave);pendingUnmark.current=null;
   void fetch(`/api/posts/${postId}/media?media_id=${mediaId}`,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({not_eaten:false}),keepalive})
    .then(async response=>{if(!response.ok)throw new DisplayError(t('unmarkPhotoFailedRetry'));window.dispatchEvent(new CustomEvent('post-created',{detail:{id:postId}}));router.refresh();})
    .catch(cause=>{setUnmarked(old=>old.filter(id=>id!==mediaId));setError(cause instanceof DisplayError?cause.message:t('unmarkPhotoFailed'));}).finally(()=>setUnmarking(false));
  };
  const leave=()=>flush(true);
  const timer=setTimeout(()=>flush(),6000);window.addEventListener('pagehide',leave);
  pendingUnmark.current={id:mediaId,undo:()=>{if(settled)return false;settled=true;clearTimeout(timer);window.removeEventListener('pagehide',leave);return true;}};
 };
 const undoUnmark=()=>{const pending=pendingUnmark.current;if(pending?.undo()){setUnmarked(old=>old.filter(id=>id!==pending.id));pendingUnmark.current=null;setUnmarking(false);setUnmarkToast(0);}};
 const replace=(mediaId:string)=>{if(removing||pendingUnmark.current)return;setError('');replacement.current={id:mediaId,attached:false,busy:false,attempts:0};window.dispatchEvent(new CustomEvent('open-entry',{detail:{entry:'camera',forPost:postId,notEaten:true}}));};
 useEffect(()=>{
  let retry:ReturnType<typeof setTimeout>|undefined,live=true;
  const finish=async()=>{
   const pending=replacement.current;if(!pending?.attached||pending.busy)return;pending.busy=true;clearTimeout(retry);
   try{
    // Attaching a photo first sets processing; removal becomes legal at ready.
    const response=await fetch(`/api/posts/${postId}/media?media_id=${pending.id}`,{method:'DELETE'});
    const waiting=response.status===409&&(await response.json().catch(()=>null))?.code==='leftovers_removal_busy';
    if((response.status===404||waiting)&&pending.attempts++<120){retry=setTimeout(()=>{void finish();},2000);return;}
    if(!response.ok)throw new DisplayError(t('replacementRemoveFailed'));
    replacement.current=null;if(live)setRemoved(old=>[...old,pending.id]);window.dispatchEvent(new CustomEvent('media-removed',{detail:{id:postId,mediaId:pending.id}}));router.refresh();
   }catch(cause){replacement.current=null;if(live)setError(cause instanceof DisplayError?cause.message:t('previousPhotoRemoveFailed'));}
   finally{pending.busy=false;if(!live&&!replacement.current)detach();}
  };
  const created=(event:Event)=>{if((event as CustomEvent).detail?.id===postId&&replacement.current){replacement.current.attached=true;void finish();}};
  const ready=(event:Event)=>{if((event as CustomEvent).detail?.id===postId)void finish();};
  const closed=()=>{if(replacement.current&&!replacement.current.attached)replacement.current=null;};
  const detach=()=>{clearTimeout(retry);window.removeEventListener('post-created',created);window.removeEventListener('post-ready',ready);window.removeEventListener('entry-closed',closed);};
  window.addEventListener('post-created',created);window.addEventListener('post-ready',ready);window.addEventListener('entry-closed',closed);
  // Closing capture can navigate Search back to Feed. Complete an already
  // attached replacement across that client navigation, then release listeners.
  return()=>{live=false;if(!replacement.current?.attached)detach();};
 },[postId,router,t]);
 const shown=slides.filter(slide=>!slide.id||!removed.includes(slide.id));
 useEffect(()=>{const receive=(event:Event)=>{const detail=(event as CustomEvent<{id:string;mediaId:string}>).detail;if(detail.id===postId)setRemoved(old=>[...old,detail.mediaId]);};window.addEventListener('media-removed',receive);return()=>window.removeEventListener('media-removed',receive);},[postId]);
 const rail=useRef<HTMLDivElement>(null);
 const lastSlide=Math.max(0,shown.length+(canAddNotEaten&&!readOnly?1:0)-1);
 const move=(step:number)=>{const element=rail.current;if(!element)return;const next=Math.max(0,Math.min(lastSlide,index+step));element.scrollTo({left:next*element.clientWidth,behavior:'smooth'});};
 return <div ref={menus} className="group relative">
  <div ref={rail} onKeyDown={event=>{if(!matchMedia("(min-width:1024px)").matches)return;if(event.key==="ArrowLeft"||event.key==="ArrowRight"){event.preventDefault();move(event.key==="ArrowRight"?1:-1);}}} className="flex snap-x snap-mandatory overflow-x-auto" onScroll={event=>{const element=event.currentTarget;const next=Math.round(element.scrollLeft/element.clientWidth);setIndex(next);onIndexChange?.(Math.min(next,shown.length-1));}} aria-label={t('mealPhotos')} tabIndex={0}>
   {shown.map((slide,i)=><div key={slide.id??`${postId}-${slide.kind??"photo"}-${i}`} className="relative aspect-square w-full shrink-0 snap-center">
    {slide.kind!=='card'?(readOnly?(href?<SharedPhotoLink href={href} label={t('openMealDetails')}><MealPhoto url={slide.url} priority={priority&&i===0} alt={caption||t('mealPhotoNumber',{number:formatNumber(locale,i+1,{useGrouping:false})})}/></SharedPhotoLink>:<MealPhoto url={slide.url} priority={priority&&i===0} alt={caption||t('mealPhotoNumber',{number:formatNumber(locale,i+1,{useGrouping:false})})}/>):<DoubleTap postId={postId} href={href} modelCommentId={modelCommentId} fingerprint={fingerprint}>
      <MealPhoto url={slide.url} priority={priority&&i===0} alt={caption||t('mealPhotoNumber',{number:formatNumber(locale,i+1,{useGrouping:false})})} />
     </DoubleTap>):href?<Link href={href} aria-label={t('openMealDetails')} className="block size-full">{nutrition}</Link>:nutrition}
    {!readOnly&&slide.not_eaten&&!unmarked.includes(slide.id??'')&&slide.id&&<details data-removal-menu className="absolute right-3 top-3 z-20"><summary aria-label={t('leftoversPhotoMenu')} className="flex size-7 cursor-pointer list-none items-center justify-center rounded-circle bg-overlay text-surface">···</summary><div className="absolute right-0 w-[230px] rounded-card border border-hairline bg-surface p-[6px] text-[15px] text-text" style={{boxShadow:'var(--color-shadow-pill)'}}><PhotoRemoval postId={postId} mediaId={slide.id} notEaten={true} foodCount={shown.filter(photo=>photo.kind!=='card'&&!photo.not_eaten).length} disabled={removing||unmarking} onBusyChange={setRemoving} className="h-tap w-full border-b border-hairline px-[10px] text-left" onRemoved={id=>setRemoved(old=>[...old,id])}/><button type="button" disabled={removing||unmarking} onClick={event=>{event.currentTarget.closest('details')?.removeAttribute('open');unmark(slide.id!);}} className="h-tap w-full border-b border-hairline px-[10px] text-left">{t('unmarkLeftovers')}</button><button type="button" disabled={removing||unmarking} onClick={event=>{event.currentTarget.closest('details')?.removeAttribute('open');replace(slide.id!);}} className="h-tap w-full border-b border-hairline px-[10px] text-left">{t('replacePhoto')}</button><p className="px-[10px] py-2 text-meta text-muted">{t('removePhotoExplanation',{whole})}</p><button type="button" onClick={event=>{event.currentTarget.closest('details')?.removeAttribute('open');}} className="h-tap w-full px-[10px] text-left">{tm('cancel')}</button></div></details>}
    {slide.not_eaten&&!unmarked.includes(slide.id??'')&&<span className="absolute bottom-3 left-3 rounded-field bg-text px-3 py-[6px] text-slide-label text-surface">{t('leftovers')}</span>}
   </div>)}
   {!readOnly&&canAddNotEaten&&<button type="button" onClick={()=>window.dispatchEvent(new CustomEvent('open-entry',{detail:{entry:'camera',forPost:postId,notEaten:true}}))} className="flex aspect-square w-full shrink-0 snap-center flex-col items-center justify-center gap-3 bg-surface text-text" aria-label={t('addLeftoversPhoto')}><span className="flex size-16 items-center justify-center rounded-card border-[1.5px] border-dashed border-ring text-[28px]">+</span><span className="text-body">{t('addAPhoto')}</span><span className="text-detail text-muted">{t('leftovers')}</span></button>}
  </div>
  {lastSlide>0&&<><button type="button" aria-label={t('previousSlide')} disabled={index===0} onClick={()=>move(-1)} className="absolute left-3 top-1/2 hidden size-8 -translate-y-1/2 items-center justify-center rounded-circle bg-surface-94 text-xl text-text opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 disabled:invisible desktop:flex">‹</button><button type="button" aria-label={t('nextSlide')} disabled={index>=lastSlide} onClick={()=>move(1)} className="absolute right-3 top-1/2 hidden size-8 -translate-y-1/2 items-center justify-center rounded-circle bg-surface-94 text-xl text-text opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 disabled:invisible desktop:flex">›</button></>}
  {unmarkToast>0&&<UndoToast key={`unmark-${unmarkToast}`} text={t('leftoversUnmarked')} ms={6000} onUndo={undoUnmark}/>}
  {error&&<p role="alert" className="px-inset text-meta text-muted">{error}</p>}
  {shown.length>1&&index<shown.length&&<span className="absolute left-3 top-3 w-fit rounded-tile bg-overlay px-2 text-meta text-surface" aria-live="polite">{t('slideCount',{current:formatNumber(locale,Math.min(index+1,shown.length),{useGrouping:false}),total:formatNumber(locale,shown.length,{useGrouping:false})})}</span>}
 </div>;
}

function SharedPhotoLink({href,label,children}:{href:string;label:string;children:ReactNode}){
 const onPhotoLike=useContext(PhotoLikeContext);
 const router=useRouter();
 const enabled=Boolean(onPhotoLike);
 const latest=useRef(onPhotoLike);
 const taps=useRef<ReturnType<typeof createTapController>|null>(null);
 useEffect(()=>{latest.current=onPhotoLike;},[onPhotoLike]);
 useEffect(()=>{
  if(!enabled)return;
  const controller=createTapController({now:()=>performance.now(),open:target=>router.push(target),vote:()=>latest.current?.()});
  taps.current=controller;
  return()=>{controller.dispose();taps.current=null;};
 },[router,href,enabled]);
 return <Link href={href} aria-label={label} className="block size-full"
  style={onPhotoLike?{touchAction:'manipulation'}:undefined}
  onPointerDown={event=>{
   if(onPhotoLike&&event.isPrimary&&event.button===0&&!event.metaKey&&!event.ctrlKey&&!event.shiftKey&&!event.altKey){
    taps.current?.down(event.clientX,event.clientY);
   }
  }}
  onPointerUp={event=>{
   if(!onPhotoLike||!event.isPrimary||event.button!==0)return;
   if(event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)taps.current?.cancel();
   else taps.current?.up(event.clientX,event.clientY,{canVote:true,href});
  }}
  onPointerCancel={()=>taps.current?.cancel()}
  onClick={event=>{
   if(onPhotoLike&&taps.current&&event.detail>0&&event.button===0&&!event.metaKey&&!event.ctrlKey&&!event.shiftKey&&!event.altKey)event.preventDefault();
  }}>
  {children}
 </Link>;
}

export function FirstPhoto({url,alt}:{url:string;alt:string}) {
 return <MealPhoto url={url} priority alt={alt}/>;
}

/* Native sibling bitmaps must retain their decode and paint lifecycle. */
/* eslint-disable @next/next/no-img-element */
function MealPhoto({url,priority,alt}:{url:string;priority:boolean;alt:string}) {
 if(priority)registerFirstPhoto();
 const t=useTranslations('post');
 const [read,setRead]=useState({path:imageIdentity(url),url,failed:false});
 const image=useRef<HTMLImageElement>(null);
 const sharpImage=useRef<HTMLImageElement>(null);
 const [sharp,setSharp]=useState<{url:string;src:string;attempt:number;phase:'decode'|'visible'|'complete'}|null>(null);
 const [nearViewport,setNearViewport]=useState(false);
 useEffect(()=>{
  if(priority||nearViewport||!image.current)return;
  return observeNearViewport(image.current,()=>setNearViewport(true));
 },[priority,nearViewport]);
 const active=retainedImageUrl(read,url);
 // #1848: a failed photo retries the same address at 1 s, 3 s and 8 s; the box
 // stays empty until the last try fails, then today's line shows.
 const retry=usePhotoRetry(active);
 const [sharpFailed,setSharpFailed]=useState<{url:string;attempt:number}|null>(null);
 useEffect(()=>{
  if(!priority||!image.current)return;
  let live=true;const controller=new AbortController();
  void firstPhotoUpgrade(active,image.current,controller.signal).then(src=>{
   if(live&&src)setSharp({url:active,src,attempt:retry.attempt,phase:'decode'});
  }).catch(()=>{if(live)setSharpFailed({url:active,attempt:retry.attempt});});
  return()=>{live=false;controller.abort();};
 },[active,priority,retry.attempt]);
 useEffect(()=>{
  if(!sharp||sharp.url!==active||!sharpImage.current)return;
  let live=true;const frames:number[]=[];
  const frame=(fn:()=>void)=>{frames.push(requestAnimationFrame(()=>{if(live)fn();}));};
  if(sharp.phase==='decode')void sharpImage.current.decode().then(()=>{
   if(live)frame(()=>frame(()=>setSharp({...sharp,phase:'visible'})));
  }).catch(()=>{if(live){setSharpFailed({url:active,attempt:sharp.attempt});finishFirstPhoto();}});
  else if(sharp.phase==='visible')frame(()=>setSharp({...sharp,phase:'complete'}));
  else finishFirstPhoto();
  return()=>{live=false;frames.forEach(cancelAnimationFrame);};
 },[active,sharp]);
 const shownSharp=sharp?.url===active?sharp:null;
 const complete=shownSharp?.phase==='complete';
 const sources=priority?firstPhotoSources(active):{src:active,srcSet:feedPhotoSrcSet(active),sizes:FEED_PHOTO_SIZES};
 return <>{!complete&&(retry.retrying||retry.failed?<div className="size-full bg-card" aria-hidden="true"/>:<img key={retry.key} ref={image} data-first-photo={priority?"":undefined} src={priority||nearViewport?sources.src:undefined} srcSet={priority||nearViewport?sources.srcSet:undefined} crossOrigin="anonymous" sizes={sources.sizes} width={1080} height={1080} fetchPriority={priority?"high":undefined} loading={priority?"eager":"lazy"} decoding="async" alt={alt} className="h-full w-full object-cover"
  onError={()=>{setRead({path:imageIdentity(active),url:active,failed:true});retry.onError();}}
  onLoad={()=>{setSharpFailed(previous=>previous?.url===active?null:previous);if(read.failed||read.url!==active||read.path!==imageIdentity(active))setRead({path:imageIdentity(active),url:active,failed:false});retry.onLoad();}}/>)}
  {/* The soft bitmap remains opaque until the mounted sharp sibling has painted. */}
  {shownSharp&&<img data-first-photo-sharp="" ref={sharpImage} data-first-photo="" src={shownSharp.src} srcSet={feedPhotoSrcSet(active)} sizes={FEED_PHOTO_SIZES} crossOrigin="anonymous" width={1080} height={1080} loading="eager" decoding="async" alt={complete?alt:''} aria-hidden={complete?undefined:true} className="pointer-events-none absolute inset-0 h-full w-full object-cover" style={{opacity:shownSharp.phase==='decode'?0:1,transition:'none'}} onError={()=>{setSharpFailed({url:active,attempt:shownSharp.attempt});finishFirstPhoto();}}/>}
  {sharpFailed?.url===active&&sharpFailed.attempt===retry.attempt&&!retry.retrying&&!retry.failed&&<span role="status" className="absolute bottom-3 left-3 rounded-field bg-surface px-2 text-meta text-text">{t('sharperPhotoFailed')}</span>}
  {retry.failed&&<span role="status" className="absolute bottom-3 left-3 rounded-field bg-surface px-2 text-meta text-text">{t('mealPhotoFailed')}</span>}</>;
}
/* eslint-enable @next/next/no-img-element */
