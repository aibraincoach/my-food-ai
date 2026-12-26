/* eslint-disable @next/next/no-img-element -- Responsive photos use the existing cacheable media route. */
"use client";
import {useDetailSecondary} from '@/components/DetailSecondary';
import {Shimmer} from '@/components/ui/Shimmer';
import {displayItemName} from '@/lib/nutrition/app-name';
import WineVolumeEditSheet from '@/components/WineVolumeEditSheet';
import {readResolution} from '@/lib/nutrition/resolution';
import WineDetails from "@/components/WineDetails";
import MealDrinkEditSheet from "@/components/MealDrinkEditSheet";
import { isDrinkItem } from "@/lib/intake/drinks-from-items";
import {sharedPotMarker} from '@/lib/nutrition/hot-pot';
import {useLocale,useTranslations} from 'next-intl';
import {useDeviceTimeZone} from '@/components/LocalTime';
import {usePhotoRetry} from '@/lib/media/photo-retry';
import {feedPhotoSrcSet} from '@/lib/posts/feed-photo-url';
import {desktopPhotoVars} from '@/lib/media/photo-box';
import {alcoholGrams,isAlcoholic,itemAlcoholUnknown} from '@/lib/intake/alcohol';
import { nutritionTableRows } from "@/lib/nutrition/table";

import {formatDate,formatNumber,formatPortion} from '@/i18n/format';
import {LocalTime} from "@/components/LocalTime";
import { Fragment, useEffect, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { useRouter } from "next/navigation";
import type { DetailItem, DetailPhoto, ItemBox } from "@/lib/posts/items";
import { tokens } from "@/lib/theme/tokens";
import { useDrinkCard } from "@/components/useDrinkCard";
import {localizeCardData, cardDataFromRow, type CardData } from "@/lib/pipeline/card-data";
import type { DrinkCardData } from "@/lib/intake/hydration";
import { ARROW_GUTTER, ResultsCard } from "@/components/ResultsCard";
import ItemRows, { outlineColor } from "@/components/ItemRows";
import ItemEditSheet from "@/components/ItemEditSheet";
import NutritionSummary from "@/components/NutritionSummary";
import NutritionTable from "@/components/NutritionTable";
import PostActions from "@/components/PostActions";
import EstimateFeedbackRow from "@/components/EstimateFeedbackRow";
import ShareCardPicture from "@/components/ShareCardPicture";
import PhotoRemoval from '@/components/PhotoRemoval';
import ReportWrongNumber from '@/components/ReportWrongNumber';
import {MealFailed,RefusedPhoto} from '@/components/OwnerMealNotices';
import PostCaption from "@/components/PostCaption";
import {usePostAuthor,type PostAuthorRow} from "@/components/PostHandle";
import PhotoRail from '@/components/PhotoRail';
import WaitExpectationLines from '@/components/WaitExpectationLines';
import MealWaiting from '@/components/MealWaiting';
import {SharedNumbersBox} from '@/components/social/SharedNumbers';
import type { FeedPost } from '@/lib/posts/feed';
import type {ReactNode} from "react";

type WaitingPost=Pick<FeedPost,'status'|'fail_reason'|'created_at'|'photoUrl'|'slides'|'needs_input'|'question'>;
export function DetailDate({ value, weekday = false }: { value: string; weekday?: boolean }) {
  return <LocalTime value={value} weekday={weekday} />;
}

function DetailImage({ photo, alt, sizes }: { photo: DetailPhoto; alt: string; sizes: string }) {
  const t=useTranslations('post');
  const src = photo.previewUrl ?? photo.url;
  // #1848: retry the same address at 1 s, 3 s and 8 s; empty box until the last try fails.
  const retry = usePhotoRetry(src);
  // Masks and boxes use the original coordinate grid, scaled to this same frame;
  // they do not require a second download of the full signed original.
  return <>{retry.retrying||retry.failed?<div className="size-full bg-card" aria-hidden="true"/>:<img key={retry.key} src={src} srcSet={feedPhotoSrcSet(src)} sizes={sizes}
    onError={retry.onError} onLoad={retry.onLoad} crossOrigin="anonymous" alt={alt}
    draggable={false} className="h-full w-full object-contain" />}
    {retry.failed && <span role="status" className="absolute bottom-3 left-3 rounded-field bg-surface px-2 text-meta text-text">{t('mealPhotoFailed')}</span>}</>;
}

function Mask({ url, photo, color, frame, fallback }: {
  url: string | null; photo: DetailPhoto; color: string; frame: CSSProperties; fallback: CSSProperties;
}) {
  const [loaded, setLoaded] = useState<{ url: string; valid: boolean } | null>(null);
  useEffect(() => {
    if (!url) return;
    let live = true;
    const image = new Image();
    image.onload = () => { if (live) setLoaded({ url, valid: image.naturalWidth === photo.width && image.naturalHeight === photo.height }); };
    image.onerror = () => { if (live) setLoaded({ url, valid: false }); };
    image.src = url;
    return () => { live = false; image.onload = null; image.onerror = null; };
  }, [url, photo.width, photo.height]);
  return url && loaded?.url === url && loaded.valid
    ? <div className="pointer-events-none absolute" style={{ ...frame, background: color, maskImage: `url("${url}")`, WebkitMaskImage: `url("${url}")`, maskSize: "100% 100%", WebkitMaskSize: "100% 100%", maskRepeat: "no-repeat" }} />
    : <div className="pointer-events-none absolute rounded-field" style={{ ...fallback, border: `${tokens.detail.outlineWidth}px solid ${color}` }} />;
}

export default function OutlineOverlay({ author, desktopModal=false, desktopHeader, desktopThread, engagement, slides=[], commentedPhotoIds=[], initialized, readOnly:givenReadOnly = false, postId, caption, eatenAt, status, photo, items:coreItems, modelCommentId=null, fingerprint=null, saved=false, cardData:coreCardData, initialDrink:givenInitialDrink, owner=false, failReason=null, createdAt, needsInput=null, question=null, refusedPhotos=[], children }: {
  failReason?:string|null; refusedPhotos?:string[];
  commentedPhotoIds?:string[];
  owner?:boolean;
  desktopModal?:boolean; desktopHeader?:ReactNode; desktopThread?:ReactNode; engagement?:ReactNode; slides?:import('@/lib/posts/items').DetailSlide[];
  cardData?: CardData; initialDrink?: DrinkCardData|null;
  createdAt?: string | null; needsInput?: unknown; question?: string | null;
  author: PostAuthorRow; initialized: boolean; readOnly?: boolean; postId: string; caption: string; eatenAt: string; status: string; photo: DetailPhoto | null; items: DetailItem[]; modelCommentId?:string|null; fingerprint?:string|null; saved?:boolean; children?:ReactNode;
}) {
  const secondary=useDetailSecondary();
  const items=secondary?.data?.items??coreItems;
  const sharedItems=items.filter(item=>sharedPotMarker(item.source_ref));
  const cardData=secondary?.data?.cardData??coreCardData;
  const initialDrink=secondary?secondary.data?.hydrated.drink??null:givenInitialDrink;
  const readOnly=secondary?secondary.data?.isDrink??true:givenReadOnly;
  const t=useTranslations('post'),tm=useTranslations('postMenu'),tn=useTranslations('nutrition'),labels=useTranslations('nutrients'),tc=useTranslations('card'),tt=useTranslations('thread');
  const router = useRouter();
  // The caption carries its author's name, never the reader's, even when the author's is missing.
  const handle=usePostAuthor(author).handle;
  const [slide,setSlide]=useState(0);
  const [removedPhotos,setRemovedPhotos]=useState<string[]>([]);
  const remainingSlides=slides.filter(entry=>!entry.id||!removedPhotos.includes(entry.id));
  const visibleSlides=desktopModal?remainingSlides:remainingSlides.filter(entry=>entry.kind==='photo');
  const photoOnly=visibleSlides.filter(entry=>entry.kind==='photo');
  const [extraCommented,setExtraCommented]=useState<string[]>([]);
  const commented=new Set([...commentedPhotoIds,...extraCommented]);
  useEffect(()=>{const on=(event:Event)=>{const detail=(event as CustomEvent<{postId:string;mediaId:string}>).detail;if(detail.postId!==postId||!detail.mediaId)return;setExtraCommented(old=>old.includes(detail.mediaId)?old:[...old,detail.mediaId]);};window.addEventListener('meal-comment-media',on);return()=>window.removeEventListener('meal-comment-media',on);},[postId]);
  useEffect(()=>{const removed=(event:Event)=>{const detail=(event as CustomEvent<{id:string;mediaId:string}>).detail;if(detail.id===postId)setRemovedPhotos(old=>[...old,detail.mediaId]);};window.addEventListener('media-removed',removed);return()=>window.removeEventListener('media-removed',removed);},[postId]);
  const canReport=Boolean(owner)&&status==='ready'&&!readOnly;
  useEffect(()=>{
    if(!initialized||canReport||typeof window==='undefined')return;
    const params=new URLSearchParams(window.location.search);
    if(params.get('report')!=='1')return;
    const url=new URL(window.location.href);
    url.searchParams.delete('report');
    window.history.replaceState(null,'',url.pathname+url.search+url.hash);
  },[initialized,canReport]);
  const showTile=canReport;
  const totalSlides=Math.max(1,visibleSlides.length)+(showTile?1:0);
  const railIndex=Math.min(Math.max(0,slide),Math.max(0,totalSlides-1));
  const railSlide=visibleSlides[railIndex];
  const activeRailMediaId=railSlide?.kind==='photo'?railSlide.id ?? null:null;
  const photoRailCount=photoOnly.length;
  useEffect(() => {
    window.dispatchEvent(new CustomEvent('meal-photo-active', {detail: {postId, index: railIndex, mediaId: activeRailMediaId, total: photoRailCount}}));
  }, [postId, railIndex, activeRailMediaId, photoRailCount]);
  useEffect(() => {
    const go=(event:Event)=>{const detail=(event as CustomEvent<{postId:string;index?:number;mediaId?:string|null}>).detail;if(detail.postId!==postId)return;if(detail.mediaId){const idx=visibleSlides.findIndex(s=>s.kind==='photo'&&s.id===detail.mediaId);if(idx>=0)setSlide(idx);return;}if(typeof detail.index==='number')setSlide(detail.index);};
    window.addEventListener('meal-photo-go',go);return()=>window.removeEventListener('meal-photo-go',go);
  }, [postId, visibleSlides]);
  const firstSlide=visibleSlides[0];
  const activePhoto:DetailPhoto|null=firstSlide?.kind==='photo'
    ? {id:firstSlide.id,url:firstSlide.url,previewUrl:firstSlide.previewUrl,width:firstSlide.width??1,height:firstSlide.height??1,not_eaten:firstSlide.not_eaten}:visibleSlides.length?null:photo;
  const [expandedNutrition,setExpandedNutrition]=useState(false);
  const drink = useDrinkCard(postId, status, eatenAt, initialDrink);
  const locale=useLocale(),viewingZone=useDeviceTimeZone();
  const cardTime=viewingZone?formatDate(locale,new Date(eatenAt),viewingZone,{hour:'numeric',minute:'2-digit'}):'';
  const ref = useRef<HTMLDivElement>(null);
  const [frameHeight,setFrameHeight]=useState(photo?Math.round(tokens.spacing.phone*photo.height/photo.width):640);
  const [width, setWidth] = useState<number>(tokens.spacing.phone);
  const [outlines, setOutlines] = useState(true);
  const [selection, setSelection] = useState<{ item: DetailItem | null; box?: ItemBox; key: number } | null>(null);
  const [drawing, setDrawing] = useState(false);
  const [drawBox, setDrawBox] = useState<ItemBox | null>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const [waiting, setWaiting] = useState(false);
  const waitPost =
    createdAt &&
    (waiting || status === 'queued' || status === 'processing' || status === 'needs_input')
      ? {
          status,
          fail_reason: failReason,
          created_at: createdAt,
          photoUrl: photo?.url ?? null,
          slides: slides.map((entry) => ({ kind: entry.kind })),
          needs_input: needsInput,
          question,
        }
      : null;
  const [renderedStatus,setRenderedStatus]=useState(status);
  if(renderedStatus!==status){setRenderedStatus(status);if(status==='ready'||status==='failed')setWaiting(false);}
  useEffect(() => {
    if (!ref.current) return;
    const observer = new ResizeObserver(([entry]) => { if (entry.contentRect.width) setWidth(entry.contentRect.width); if(desktopModal&&entry.contentRect.height)setFrameHeight(entry.contentRect.height); });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [desktopModal]);


  // Every slide in the meal-page rail shares one box height (square on a
  // phone, the dialog frame on desktop); photos stay uncropped (object-contain).
  const height=desktopModal?frameHeight:width;
  // Geometry follows the photo actually shown (slide 0 = activePhoto), so the
  // outlines stay aligned after an in-place removal of the first photo.
  const scale = activePhoto ? Math.min(width / activePhoto.width, height / activePhoto.height) : 1;
  const offsetX = activePhoto ? (width - activePhoto.width * scale) / 2 : 0;
  const offsetY = activePhoto ? (height - activePhoto.height * scale) / 2 : 0;
  const frame = activePhoto ? { left: offsetX, top: offsetY, width: activePhoto.width * scale, height: activePhoto.height * scale } : {};
  const boxStyle = (box: ItemBox): CSSProperties => ({ left: offsetX + box.left * scale, top: offsetY + box.top * scale,
    width: (box.right - box.left) * scale, height: (box.bottom - box.top) * scale });
  const point = (event: { clientX: number; clientY: number }) => {
    if (!activePhoto || !ref.current) return null;
    const rect = ref.current.getBoundingClientRect();
    const ratio = Math.min(rect.width / activePhoto.width, rect.height / activePhoto.height);
    const x = (event.clientX - rect.left - (rect.width - activePhoto.width * ratio) / 2) / ratio;
    const y = (event.clientY - rect.top - (rect.height - activePhoto.height * ratio) / 2) / ratio;
    return { x: Math.max(0, Math.min(activePhoto.width, x)), y: Math.max(0, Math.min(activePhoto.height, y)) };
  };
  const pointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (!drawing) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    start.current = point(event);
    setDrawBox(null);
  };
  const pointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const p = point(event); const a = start.current;
    if (!drawing || !p || !a) return;
    setDrawBox({ left: Math.min(a.x, p.x), top: Math.min(a.y, p.y), right: Math.max(a.x, p.x), bottom: Math.max(a.y, p.y) });
  };
  const pointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const a = start.current; const p = point(event); start.current = null;
    if (!drawing || !a || !p) return;
    const box = { left: Math.min(a.x, p.x), top: Math.min(a.y, p.y), right: Math.max(a.x, p.x), bottom: Math.max(a.y, p.y) };
    setDrawing(false); setDrawBox(null);
    setSelection((current) => current ? { ...current, box: box.right - box.left > 1 && box.bottom - box.top > 1 ? box : current.box } : null);
  };
  const add = () => { setDrawing(false); setSelection({ item: null, key: Date.now() }); };
  const displayCard = drink ? { ...cardDataFromRow({ items, eatenAt, drink },locale,{t:tc,tn}), footer: cardData?.wording?localizeCardData(cardData,locale,{t:tc,tn}).footer:cardData?.footer }
    : cardData?.wording?localizeCardData(cardData,locale,{t:tc,tn}):cardDataFromRow({ items, eatenAt },locale,{t:tc,tn});
  const showNutrition = initialized && (items.length > 0 || status === "ready");
  // Numbers from before a correction stay, dimmed, until the new ones are there.
  const working = waiting || ["queued", "processing"].includes(status);
  // Why it waits, and that the numbers are old, is for the owner. Others read one word, as on every shared card.
  const redoing = working && owner;
  const shareCardKey = JSON.stringify([eatenAt, fingerprint, items.map(item => [item.id, item.name, item.portion_grams, item.portion_text, item.calories, item.protein_g, item.carbs_g, item.fat_g]), drink ?? null]);
  const shareCard = owner && status === 'ready' && showNutrition
    ? <ShareCardPicture postId={postId} owner={owner} mealKey={shareCardKey} />
    : null;
  const activePhotoOnlyIndex=activeRailMediaId?photoOnly.findIndex(entry=>entry.id===activeRailMediaId):-1;
  const counterCurrent=activePhotoOnlyIndex>=0?activePhotoOnlyIndex+1:Math.min(railIndex+1,photoOnly.length);
  const Container=desktopModal?"div":Fragment;
  const photoColumn=<>
    {photoOnly.length > 1 && <div className="px-inset pb-2">
      <p className="text-detail font-semibold">{tt('groupPhotoCounter', {current: formatNumber(locale, counterCurrent, {useGrouping: false}), total: formatNumber(locale, photoOnly.length, {useGrouping: false})})}</p>
      <div className="mt-2 flex gap-2 overflow-x-auto">{photoOnly.map((entry, index) => entry.id ? <button key={entry.id} type="button" aria-label={t('mealPhotoNumber',{number:formatNumber(locale,index+1,{useGrouping:false})})} aria-current={index===activePhotoOnlyIndex?'true':undefined} onClick={() => { const slideIdx=visibleSlides.findIndex(s=>s.kind==='photo'&&s.id===entry.id); if(slideIdx>=0)setSlide(slideIdx); }} className={`relative h-12 w-12 shrink-0 overflow-hidden rounded-thumb border ${index === activePhotoOnlyIndex ? 'border-text' : 'border-transparent'}`}>
        <img src={entry.previewUrl ?? entry.url} alt="" className="size-full object-cover"/>
        {commented.has(entry.id) && <span className="absolute bottom-0.5 right-0.5 size-2 rounded-circle bg-accent"/>}
      {owner&&refusedPhotos.includes(entry.id)&&<span aria-hidden="true" data-refused-dot className="absolute right-0.5 top-0.5 size-3 rounded-full border-2 border-white bg-accent-deep"/>}</button> : null)}</div>
    </div>}
    <PhotoRail count={totalSlides} index={railIndex} onIndexChange={setSlide} locked={drawing} label={t('mealPhotos')}>
    <div ref={ref} data-failed-photo-placeholder={status === "failed" && !photo && !showNutrition ? true : undefined} className="relative w-full shrink-0 snap-center overflow-hidden bg-card" style={{ height, touchAction: drawing ? "none" : "auto" }}
      onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerUp}
      onPointerCancel={() => { start.current = null; setDrawBox(null); }}
      onClick={(event) => {
        if(railIndex>0)return;
        if (drawing || selection) return;
        if(readOnly || !initialized || !outlines)return;
        const p = point(event); if (!p) return;
        const hit = items.filter((item) => item.box && p.x >= item.box.left && p.x <= item.box.right && p.y >= item.box.top && p.y <= item.box.bottom)
          .sort((a, b) => (a.box!.right - a.box!.left) * (a.box!.bottom - a.box!.top) - (b.box!.right - b.box!.left) * (b.box!.bottom - b.box!.top))[0];
        if (hit) setSelection({ item: hit, key: Date.now() });
      }}>
      {activePhoto && (!drink || drink.source === 'item') ? <>
        <DetailImage photo={activePhoto!} alt={caption || t('mealPhoto')} sizes={`${width}px`} />
        {outlines && items.map((item, index) => item.box ? <div key={item.id}>
          <Mask url={outlines ? item.maskUrl : null} photo={activePhoto!} color={outlineColor(index)} frame={frame} fallback={boxStyle(item.box)} />
          <button type="button" disabled={!initialized || readOnly} aria-label={t('editItem',{name:displayItemName(item,tn)})} className="absolute max-w-full rounded-chip py-grid text-label font-semibold text-white"
            style={{ left: offsetX + item.box.left * scale, top: offsetY + item.box.top * scale, paddingLeft: tokens.detail.chipX, paddingRight: tokens.detail.chipX, background: outlineColor(index) }}
            onClick={(event) => { event.stopPropagation(); setSelection({ item, key: Date.now() }); }}>
            {isAlcoholic(item) ? (!itemAlcoholUnknown(item) ? t('itemAlcohol',{name:displayItemName(item,tn),amount:formatNumber(locale,Math.round(alcoholGrams(item.micronutrients)),{useGrouping:false})}) : t('itemAlcoholUnavailable',{name:displayItemName(item,tn)})) : item.portion_grams == null ? displayItemName(item,tn) : t('itemAmount',{name:displayItemName(item,tn),amount:formatPortion(locale,item.portion_grams)})}
          </button>
        </div> : null)}
        {drawBox ? <div className="pointer-events-none absolute rounded-field border-2 border-text" style={boxStyle(drawBox)} /> : null}
        {items.some(item=>item.box)&&<span className="pointer-events-none absolute bottom-3 right-3 rounded-field bg-overlay px-[10px] py-[5px] text-meta text-white">{t('outlinesHint')}</span>}
      </> : showNutrition ? <ResultsCard t={tc} tn={tn} locale={locale} data={displayCard} size={width} time={cardTime} gutter={visibleSlides.length>1?ARROW_GUTTER:0} /> : status === "failed" || (owner && working) ? <div {...(status==='failed'?{role:'status','aria-label':t('loadingMeal')}:{'aria-hidden':true})} className="flex h-full flex-col justify-center gap-3 px-inset"><Shimmer width="70%"/><Shimmer width="45%"/><Shimmer width="60%"/></div> : <div role="status" className="flex h-full items-center justify-center px-screen-x text-body text-muted">{owner && status === "needs_input" ? t('quickQuestion') : null}</div>}
      {!readOnly&&status==='ready'&&firstSlide?.kind==='photo'&&firstSlide.id&&<div className="absolute bottom-3 left-3 z-20" onClick={event=>event.stopPropagation()}><PhotoRemoval postId={firstSlide.postId??postId} mediaId={firstSlide.id} notEaten={Boolean(firstSlide.not_eaten)} foodCount={remainingSlides.filter(entry=>entry.kind==='photo'&&!entry.not_eaten&&(entry.postId??postId)===(firstSlide.postId??postId)).length} className="min-h-tap rounded-field bg-surface px-3 text-detail text-text" onRemoved={()=>{setWaiting(true);setOutlines(false);}}/></div>}
    </div>
    {visibleSlides.slice(1).map((entry,i)=><div key={entry.id??entry.url??i} className="relative w-full shrink-0 snap-center overflow-hidden bg-card" style={{height}}>{entry.kind==='photo'?<DetailImage photo={{id:entry.id,url:entry.url,previewUrl:entry.previewUrl,width:entry.width??1,height:entry.height??1,not_eaten:entry.not_eaten}} alt={entry.not_eaten?t('leftovers'):t('mealPhotoNumber',{number:formatNumber(locale,i+2,{useGrouping:false})})} sizes={`${width}px`}/>:<ResultsCard t={tc} tn={tn} locale={locale} data={displayCard} size={width} time={cardTime}/>}{!readOnly&&status==='ready'&&entry.kind==='photo'&&entry.id&&<div className="absolute bottom-3 left-3 z-20" onClick={event=>event.stopPropagation()}><PhotoRemoval postId={entry.postId??postId} mediaId={entry.id} notEaten={Boolean(entry.not_eaten)} foodCount={remainingSlides.filter(e=>e.kind==='photo'&&!e.not_eaten&&(e.postId??postId)===(entry.postId??postId)).length} className="min-h-tap rounded-field bg-surface px-3 text-detail text-text" onRemoved={()=>{setWaiting(true);setOutlines(false);}}/></div>}</div>)}
    {showTile&&<button type="button" onClick={()=>window.dispatchEvent(new CustomEvent('open-entry',{detail:{entry:'camera',forPost:postId,notEaten:true}}))} className="flex w-full shrink-0 snap-center flex-col items-center justify-center gap-3 bg-surface text-text" style={{height}} aria-label={t('addLeftoversPhoto')}><span className="flex size-16 items-center justify-center rounded-card border-[1.5px] border-dashed border-ring text-[28px]">+</span><span className="text-body">{t('addAPhoto')}</span><span className="text-detail text-muted">{t('leftovers')}</span></button>}
    </PhotoRail>
  </>;
  return <Container {...(desktopModal?{className:"desktop-post-content",style:desktopPhotoVars(activePhoto)}:{})}>
    {desktopModal?<div>{photoColumn}</div>:photoColumn}
    {!desktopModal&&totalSlides>1&&<div data-photo-dots aria-hidden="true" className="flex justify-center gap-[5px] py-[10px]">{Array.from({length:totalSlides},(_,dot)=><span key={dot} className={`size-[6px] shrink-0 rounded-circle ${dot===railIndex?'bg-text':'bg-ring'}`}/>)}</div>}
    {!desktopModal&&shareCard&&<div className="px-screen-x py-[14px]">{shareCard}</div>}
    <Container {...(desktopModal?{className:"desktop-post-record"}:{})}>
    {desktopModal&&desktopHeader}
    {desktopModal&&shareCard&&<div className="px-inset pt-3"><div className="w-[260px] max-w-full">{shareCard}</div></div>}
    {engagement}
    <Container {...(desktopModal?{className:"desktop-post-scroll"}:{})}>
    <Container {...(desktopModal?{className:"desktop-post-actions"}:{})}><PostActions detail status={status} postId={postId} modelCommentId={modelCommentId} fingerprint={fingerprint} drink={readOnly} saved={saved}/></Container>
    {owner&&activeRailMediaId&&refusedPhotos.includes(activeRailMediaId)&&<div className="px-inset pt-2"><RefusedPhoto number={photoOnly.length>1?photoOnly.findIndex(entry=>entry.id===activeRailMediaId)+1:undefined} postId={slides.find(entry=>entry.id===activeRailMediaId)?.postId??postId} ready={status==='ready'}/></div>}
    <div className="px-inset"><PostCaption postId={postId} handle={handle} caption={caption}/></div>
    {owner&&status==='failed'&&!initialized&&<div className="px-inset py-2"><MealFailed page postId={postId} reason={failReason} photo={photoOnly.length>0} onDelete={()=>window.dispatchEvent(new CustomEvent('delete-post',{detail:{id:postId}}))} onRetried={()=>{setWaiting(true);router.refresh();void fetch('/api/jobs/tick').catch(()=>{});}}/></div>}
    {showNutrition&&<>
    <div className={redoing?'opacity-50':undefined}>
      <NutritionSummary items={items}/>
      <WineDetails items={items}/>
      {items.some(itemAlcoholUnknown)&&<p role="note" className="px-inset py-2 text-detail text-muted">{t('alcoholIncomplete')}</p>}
      {sharedItems.length>0&&<div data-shared-items className="px-inset text-label text-muted">{sharedItems.map(item=><p key={item.id}><span data-i18n-stored>{item.name}</span>{item.portion_text?.trim()&&<> · <span data-i18n-stored>{item.portion_text}</span></>}{sharedPotMarker(item.source_ref)?.kind==='raw'&&<> · {t('countedAsCooked')}</>}</p>)}</div>}
      {desktopModal&&<ItemRows disabled={!initialized||readOnly} items={items} onSelect={item=>setSelection({item,key:Date.now()})} onAdd={add}/>}
    </div>
      <button type="button" onClick={()=>setExpandedNutrition(value=>!value)} aria-expanded={expandedNutrition} aria-controls={`all-nutrients-${postId}`} className="flex min-h-tap w-full items-center justify-between gap-2 px-inset pt-[10px] text-detail">
        <span aria-live="polite" className="text-muted">{t(redoing?'workingOutNew':'consumedAll')}</span><span className="flex items-center gap-1 font-medium">{expandedNutrition?t('showLess'):t('showAll',{count:nutritionTableRows(items,tn,labels,locale).length,amount:formatNumber(locale,nutritionTableRows(items,tn,labels,locale).length,{useGrouping:false})})} <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" className={expandedNutrition?'rotate-180':''} aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></span>
      </button>
    <div className={redoing?'opacity-50':undefined}>
      {children}
      {expandedNutrition&&<div id={`all-nutrients-${postId}`}>
        {drawing&&<div className="flex justify-between px-inset text-comment"><button className="min-h-tap" onClick={()=>{setDrawing(false);setDrawBox(null);setSelection(current=>current?{...current,box:undefined}:null);}}>{t('continueWithoutBox')}</button><button className="min-h-tap text-muted" onClick={()=>{setDrawing(false);setDrawBox(null);}}>{tm('cancel')}</button></div>}
        {!desktopModal&&<ItemRows disabled={!initialized||readOnly} items={items} onSelect={item=>setSelection({item,key:Date.now()})} onAdd={add}/>}
        <NutritionTable items={items}/>
      </div>}
    </div>
    </>}
    {canReport?<EstimateFeedbackRow postId={postId} modelCommentId={modelCommentId} fingerprint={fingerprint} className="mx-inset border-t border-hairline pt-1"/>:null}
    {canReport&&initialized&&<div className="px-inset py-2"><ReportWrongNumber postId={postId}/></div>}
    {waitPost&&owner ? <div className="px-inset py-2">{initialized?<WaitExpectationLines again={showNutrition?'why':'full'} postId={postId} post={waitPost as WaitingPost}/>:<MealWaiting page post={{...(waitPost as WaitingPost),id:postId}}/>}</div> : working&&!owner ? <div className="px-inset py-2"><SharedNumbersBox numbers={showNutrition?'updating':'coming'}>{null}</SharedNumbersBox></div> : null}
    </Container>
    {desktopModal&&desktopThread}
    </Container>
    {selection?.item&&readResolution(selection.item.resolution)?.wine?<WineVolumeEditSheet key={selection.key} postId={selection.item!.postId??postId} item={selection.item} index={items.findIndex(item=>item.id===selection.item!.id)} open={!drawing} onClose={()=>setSelection(null)} onSaved={()=>{setSelection(null);setWaiting(true);router.refresh();void fetch('/api/jobs/tick').catch(()=>{});}}/>:selection?.item&&isDrinkItem(selection.item)&&!isAlcoholic(selection.item)?<MealDrinkEditSheet key={selection.key} postId={selection.item!.postId??postId} item={selection.item} index={items.findIndex(item=>item.id===selection.item!.id)} open={!drawing} onClose={()=>setSelection(null)} onSaved={()=>{setSelection(null);setWaiting(true);router.refresh();}}/>  :selection ? <ItemEditSheet key={selection.key} postId={selection.item?.postId??postId} item={selection.item} box={selection.box} open={!drawing}
      color={outlineColor(selection.item ? Math.max(0, items.findIndex((item) => item.id === selection.item!.id)) : items.length)}
      onClose={() => setSelection(null)} onAdd={add}
      onDraw={photo ? () => { setOutlines(true); setDrawing(true); } : undefined}
      onSaved={() => { setSelection(null); setWaiting(true); router.refresh(); void fetch("/api/jobs/tick").catch(() => {}); }} /> : null}
  </Container>;
}
