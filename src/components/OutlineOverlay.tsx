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
import {imageIdentity} from '@/lib/media/retained-image';
import {feedPhotoSrcSet} from '@/lib/posts/feed-photo-url';
import {createPhotoSwipe,stepPhotoSlide} from '@/lib/media/photo-swipe';
import {desktopPhotoVars,photoBoxStyle} from '@/lib/media/photo-box';
import {alcoholGrams,isAlcoholic,itemAlcoholUnknown} from '@/lib/intake/alcohol';
import { nutritionTableRows } from "@/lib/nutrition/table";

import {formatDate,formatNumber,formatPortion} from '@/i18n/format';
import {LocalTime} from "@/components/LocalTime";
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent } from "react";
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
import PhotoRemoval from '@/components/PhotoRemoval';
import PostCaption from "@/components/PostCaption";
import {usePostHandle} from "@/components/PostHandle";
import type {ReactNode} from "react";

export function DetailDate({ value, weekday = false }: { value: string; weekday?: boolean }) {
  return <LocalTime value={value} weekday={weekday} />;
}

function DetailImage({ photo, alt, sizes }: { photo: DetailPhoto; alt: string; sizes: string }) {
  const t=useTranslations('post');
  const src = photo.previewUrl ?? photo.url;
  const [failed, setFailed] = useState<string | null>(null);
  // Masks and boxes use the original coordinate grid, scaled to this same frame;
  // they do not require a second download of the full signed original.
  return <><img src={src} srcSet={feedPhotoSrcSet(src)} sizes={sizes}
    onError={() => setFailed(imageIdentity(src))} crossOrigin="anonymous" alt={alt}
    draggable={false} className="h-full w-full object-contain" />
    {failed === imageIdentity(src) && <span role="status" className="absolute bottom-3 left-3 rounded-field bg-surface px-2 text-meta text-text">{t('mealPhotoFailed')}</span>}</>;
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

export default function OutlineOverlay({ desktopModal=false, desktopHeader, desktopThread, engagement, slides=[], initialized, readOnly:givenReadOnly = false, postId, caption, eatenAt, status, photo, items:coreItems, modelCommentId=null, fingerprint=null, saved=false, handle:providedHandle, cardData:coreCardData, initialDrink:givenInitialDrink, children }: {
  desktopModal?:boolean; desktopHeader?:ReactNode; desktopThread?:ReactNode; engagement?:ReactNode; slides?:import('@/lib/posts/items').DetailSlide[];
  cardData?: CardData; initialDrink?: DrinkCardData|null;
  initialized: boolean; readOnly?: boolean; postId: string; caption: string; eatenAt: string; status: string; photo: DetailPhoto | null; items: DetailItem[]; modelCommentId?:string|null; fingerprint?:string|null; saved?:boolean; handle?:string; children?:ReactNode;
}) {
  const secondary=useDetailSecondary();
  const items=secondary?.data?.items??coreItems;
  const sharedItems=items.filter(item=>sharedPotMarker(item.source_ref));
  const cardData=secondary?.data?.cardData??coreCardData;
  const initialDrink=secondary?secondary.data?.hydrated.drink??null:givenInitialDrink;
  const readOnly=secondary?secondary.data?.isDrink??true:givenReadOnly;
  const t=useTranslations('post'),tm=useTranslations('postMenu'),tn=useTranslations('nutrition'),labels=useTranslations('nutrients'),tc=useTranslations('card');
  const router = useRouter();
  const handle=usePostHandle(providedHandle);
  const [slide,setSlide]=useState(0);
  const [removedPhotos,setRemovedPhotos]=useState<string[]>([]);
  const remainingSlides=slides.filter(entry=>!entry.id||!removedPhotos.includes(entry.id));
  const visibleSlides=desktopModal?remainingSlides:remainingSlides.filter(entry=>entry.kind==='photo');
  useEffect(()=>{const removed=(event:Event)=>{const detail=(event as CustomEvent<{id:string;mediaId:string}>).detail;if(detail.id===postId)setRemovedPhotos(old=>[...old,detail.mediaId]);};window.addEventListener('media-removed',removed);return()=>window.removeEventListener('media-removed',removed);},[postId]);
  const selectedIndex=Math.min(slide,Math.max(0,visibleSlides.length-1));
  const selectedSlide=visibleSlides[selectedIndex];
  const activePhoto:DetailPhoto|null=selectedSlide?.kind==='photo'
    ? {id:selectedSlide.id,url:selectedSlide.url,previewUrl:selectedSlide.previewUrl,width:selectedSlide.width??1,height:selectedSlide.height??1,not_eaten:selectedSlide.not_eaten}:visibleSlides.length?null:photo;
  useEffect(()=>{const key=(event:KeyboardEvent)=>{if(!desktopModal&&!window.matchMedia('(min-width:1024px)').matches)return;const frame=ref.current,target=event.target as HTMLElement|null,dialog=frame?.closest('dialog');if(!frame||frame.getClientRects().length===0||(dialog&&!dialog.open)||event.defaultPrevented||event.metaKey||event.ctrlKey||event.altKey||event.shiftKey||target?.closest('input,textarea,select,[contenteditable="true"]')||(target?.closest('[role="dialog"]')&&target.closest('[role="dialog"]')!==dialog))return;const step=event.key==='ArrowRight'?1:event.key==='ArrowLeft'?-1:0;if(step&&visibleSlides.length>1){event.preventDefault();setSlide(value=>stepPhotoSlide(value,visibleSlides.length,step));}};window.addEventListener('keydown',key);return()=>window.removeEventListener('keydown',key);},[desktopModal,visibleSlides.length]);
  const [expandedNutrition,setExpandedNutrition]=useState(false);
  const drink = useDrinkCard(postId, status, eatenAt, initialDrink);
  const wholePhoto = Boolean(activePhoto) && !desktopModal && (!drink || drink.source === 'item');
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
  const [renderedStatus,setRenderedStatus]=useState(status);
  if(renderedStatus!==status){setRenderedStatus(status);if(status==='ready'||status==='failed')setWaiting(false);}
  useEffect(() => {
    if (!ref.current) return;
    const observer = new ResizeObserver(([entry]) => { if (entry.contentRect.width) setWidth(entry.contentRect.width); if((desktopModal||wholePhoto)&&entry.contentRect.height)setFrameHeight(entry.contentRect.height); });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [desktopModal,wholePhoto]);


  const height=desktopModal||wholePhoto?frameHeight:width;
  const scale = photo ? Math.min(width / photo.width, height / photo.height) : 1;
  const offsetX = photo ? (width - photo.width * scale) / 2 : 0;
  const offsetY = photo ? (height - photo.height * scale) / 2 : 0;
  const frame = photo ? { left: offsetX, top: offsetY, width: photo.width * scale, height: photo.height * scale } : {};
  const boxStyle = (box: ItemBox): CSSProperties => ({ left: offsetX + box.left * scale, top: offsetY + box.top * scale,
    width: (box.right - box.left) * scale, height: (box.bottom - box.top) * scale });
  const point = (event: { clientX: number; clientY: number }) => {
    if (!photo || !ref.current) return null;
    const rect = ref.current.getBoundingClientRect();
    const ratio = Math.min(rect.width / photo.width, rect.height / photo.height);
    const x = (event.clientX - rect.left - (rect.width - photo.width * ratio) / 2) / ratio;
    const y = (event.clientY - rect.top - (rect.height - photo.height * ratio) / 2) / ratio;
    return { x: Math.max(0, Math.min(photo.width, x)), y: Math.max(0, Math.min(photo.height, y)) };
  };
  // Gesture behavior belongs to this existing frame; no second viewer or wrapper.
  const swipeSnapshot=useRef({index:selectedIndex,count:visibleSlides.length,width});
  useLayoutEffect(()=>{swipeSnapshot.current={index:selectedIndex,count:visibleSlides.length,width};},[selectedIndex,visibleSlides.length,width]);
  const photoSwipe=useRef<ReturnType<typeof createPhotoSwipe>|null>(null);
  useLayoutEffect(()=>{const swipe=createPhotoSwipe({snapshot:()=>swipeSnapshot.current,offset:()=>{},step:step=>setSlide(value=>stepPhotoSlide(value,swipeSnapshot.current.count,step))});photoSwipe.current=swipe;return()=>{swipe.cancelAll();photoSwipe.current=null;};},[]);
  const [photoZoomed,setPhotoZoomed]=useState(false);
  useEffect(()=>{const viewport=window.visualViewport;if(!viewport)return;const update=()=>{const zoomed=viewport.scale>1;setPhotoZoomed(zoomed);if(zoomed)photoSwipe.current?.cancelAll();};const frame=requestAnimationFrame(update);viewport.addEventListener('resize',update);return()=>{cancelAnimationFrame(frame);viewport.removeEventListener('resize',update);};},[]);
  const swiped=useRef(false);
  const swipePoint=(event:PointerEvent<HTMLDivElement>)=>({id:event.pointerId,x:event.clientX,y:event.clientY});
  const pointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (!drawing) {
      swiped.current=false;
      if(event.pointerType==='mouse'||selection||(window.visualViewport?.scale??1)>1||(event.target as HTMLElement).closest('button,input,textarea,select,a')){photoSwipe.current?.cancelAll();return;}
      photoSwipe.current?.down(swipePoint(event));return;
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    start.current = point(event);
    setDrawBox(null);
  };
  const pointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if(!drawing){if((window.visualViewport?.scale??1)>1){photoSwipe.current?.cancelAll();return;}if(photoSwipe.current?.move(swipePoint(event))){swiped.current=true;event.currentTarget.setPointerCapture(event.pointerId);}return;}
    const p = point(event); const a = start.current;
    if (!drawing || !p || !a) return;
    setDrawBox({ left: Math.min(a.x, p.x), top: Math.min(a.y, p.y), right: Math.max(a.x, p.x), bottom: Math.max(a.y, p.y) });
  };
  const pointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if(!drawing){photoSwipe.current?.up(swipePoint(event));return;}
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
  const Container=desktopModal?"div":Fragment;
  return <Container {...(desktopModal?{className:"desktop-post-content",style:desktopPhotoVars(activePhoto)}:{})}>
    <div ref={ref} data-failed-photo-placeholder={status === "failed" && !photo && !showNutrition ? true : undefined} className="relative w-full overflow-hidden bg-card" style={{ ...(wholePhoto&&activePhoto?photoBoxStyle(activePhoto):{height}), touchAction: drawing ? "none" : !photoZoomed&&visibleSlides.length>1 ? "pan-y pinch-zoom" : "auto" }}
      onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerUp}
      onPointerCancel={event => { photoSwipe.current?.cancel(event.pointerId);start.current = null; setDrawBox(null); }}
      onLostPointerCapture={event=>{if(event.target===event.currentTarget)photoSwipe.current?.cancel(event.pointerId);}}
      onClickCapture={event=>{if(swiped.current&&event.detail!==0){event.preventDefault();event.stopPropagation();}}}
      onClick={(event) => {
        if(selectedIndex>0)return;
        if (drawing || selection) return;
        if(readOnly || !initialized || !outlines)return;
        const p = point(event); if (!p) return;
        const hit = items.filter((item) => item.box && p.x >= item.box.left && p.x <= item.box.right && p.y >= item.box.top && p.y <= item.box.bottom)
          .sort((a, b) => (a.box!.right - a.box!.left) * (a.box!.bottom - a.box!.top) - (b.box!.right - b.box!.left) * (b.box!.bottom - b.box!.top))[0];
        if (hit) setSelection({ item: hit, key: Date.now() });
      }}>
      {selectedIndex>0 ? selectedSlide?.kind==='photo'&&activePhoto?<DetailImage key={selectedSlide.id??selectedSlide.url} photo={activePhoto} alt={selectedSlide.not_eaten?t('leftovers'):t('mealPhotoNumber',{number:formatNumber(locale,selectedIndex+1,{useGrouping:false})})} sizes={`${width}px`}/>:<ResultsCard t={tc} tn={tn} locale={locale} data={displayCard} size={width} time={cardTime}/> : activePhoto && (!drink || drink.source === 'item') ? <>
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
        <span className="pointer-events-none absolute bottom-3 right-3 rounded-field bg-overlay px-[10px] py-[5px] text-meta text-white">{t('outlinesHint')}</span>
      </> : showNutrition ? <ResultsCard t={tc} tn={tn} locale={locale} data={displayCard} size={width} time={cardTime} gutter={visibleSlides.length>1?ARROW_GUTTER:0} /> : status === "failed" ? <div role="status" aria-label={t('loadingMeal')} className="flex h-full flex-col justify-center gap-3 px-inset"><Shimmer width="70%"/><Shimmer width="45%"/><Shimmer width="60%"/></div> : <div role="status" className="flex h-full items-center justify-center px-screen-x text-body text-muted">{status === "needs_input" ? t('quickQuestion') : t('processingLow')}</div>}
      {!readOnly&&status==='ready'&&selectedSlide?.kind==='photo'&&selectedSlide.id&&<div className="absolute bottom-3 left-3 z-20" onClick={event=>event.stopPropagation()}><PhotoRemoval postId={postId} mediaId={selectedSlide.id} notEaten={Boolean(selectedSlide.not_eaten)} foodCount={remainingSlides.filter(entry=>entry.kind==='photo'&&!entry.not_eaten).length} className="min-h-tap rounded-field bg-surface px-3 text-detail text-text" onRemoved={()=>{setWaiting(true);setOutlines(false);}}/></div>}
      {visibleSlides.length>1&&<><button type="button" aria-label={t('previousSlide')} disabled={selectedIndex===0} onClick={event=>{event.stopPropagation();setSlide(Math.max(0,selectedIndex-1));}} className="absolute left-3 top-1/2 size-9 rounded-circle bg-white/90 text-[24px] text-text disabled:invisible">‹</button><button type="button" aria-label={t('nextSlide')} disabled={selectedIndex>=visibleSlides.length-1} onClick={event=>{event.stopPropagation();setSlide(Math.min(Math.max(0,visibleSlides.length-1),selectedIndex+1));}} className="absolute right-3 top-1/2 size-9 rounded-circle bg-white/90 text-[24px] text-text disabled:invisible">›</button><span className="absolute right-3 top-3 rounded-pill bg-overlay px-2 py-1 text-meta text-white">{t('slideCount',{current:formatNumber(locale,selectedIndex+1,{useGrouping:false}),total:formatNumber(locale,Math.max(1,visibleSlides.length),{useGrouping:false})})}</span></>}
    </div>
    <Container {...(desktopModal?{className:"desktop-post-record"}:{})}>
    {desktopModal&&desktopHeader}
    {engagement}
    <Container {...(desktopModal?{className:"desktop-post-scroll"}:{})}>
    <Container {...(desktopModal?{className:"desktop-post-actions"}:{})}><PostActions detail status={status} postId={postId} modelCommentId={modelCommentId} fingerprint={fingerprint} drink={readOnly} saved={saved}/></Container>
    <div className="px-inset"><PostCaption postId={postId} handle={handle} caption={caption}/></div>
    {showNutrition&&<>
      <NutritionSummary items={items}/>
      <WineDetails items={items}/>
      {items.some(itemAlcoholUnknown)&&<p role="note" className="px-inset py-2 text-detail text-muted">{t('alcoholIncomplete')}</p>}
      {sharedItems.length>0&&<div data-shared-items className="px-inset text-label text-muted">{sharedItems.map(item=><p key={item.id}><span data-i18n-stored>{item.name}</span>{item.portion_text?.trim()&&<> · <span data-i18n-stored>{item.portion_text}</span></>}</p>)}</div>}
      {desktopModal&&<ItemRows disabled={!initialized||readOnly} items={items} onSelect={item=>setSelection({item,key:Date.now()})} onAdd={add}/>}
      <button type="button" onClick={()=>setExpandedNutrition(value=>!value)} aria-expanded={expandedNutrition} aria-controls={`all-nutrients-${postId}`} className="flex min-h-tap w-full items-center justify-between gap-2 px-inset pt-[10px] text-detail">
        <span className="text-muted">{t('consumedAll')}</span><span className="flex items-center gap-1 font-medium">{expandedNutrition?t('showLess'):t('showAll',{count:nutritionTableRows(items,tn,labels,locale).length,amount:formatNumber(locale,nutritionTableRows(items,tn,labels,locale).length,{useGrouping:false})})} <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" className={expandedNutrition?'rotate-180':''} aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></span>
      </button>
      {children}
      {expandedNutrition&&<div id={`all-nutrients-${postId}`}>
        {drawing&&<div className="flex justify-between px-inset text-comment"><button className="min-h-tap" onClick={()=>{setDrawing(false);setDrawBox(null);setSelection(current=>current?{...current,box:undefined}:null);}}>{t('continueWithoutBox')}</button><button className="min-h-tap text-muted" onClick={()=>{setDrawing(false);setDrawBox(null);}}>{tm('cancel')}</button></div>}
        {!desktopModal&&<ItemRows disabled={!initialized||readOnly} items={items} onSelect={item=>setSelection({item,key:Date.now()})} onAdd={add}/>}
        <NutritionTable items={items}/>
      </div>}
    </>}
    {waiting || ["queued", "processing"].includes(status) ? <p role="status" className="px-screen-x text-meta text-muted">{t('updatingNutrition')}</p> : null}
    </Container>
    {desktopModal&&desktopThread}
    </Container>
    {selection?.item&&readResolution(selection.item.resolution)?.wine?<WineVolumeEditSheet key={selection.key} postId={postId} item={selection.item} index={items.findIndex(item=>item.id===selection.item!.id)} open={!drawing} onClose={()=>setSelection(null)} onSaved={()=>{setSelection(null);setWaiting(true);router.refresh();void fetch('/api/jobs/tick').catch(()=>{});}}/>:selection?.item&&isDrinkItem(selection.item)&&!isAlcoholic(selection.item)?<MealDrinkEditSheet key={selection.key} postId={postId} item={selection.item} index={items.findIndex(item=>item.id===selection.item!.id)} open={!drawing} onClose={()=>setSelection(null)} onSaved={()=>{setSelection(null);setWaiting(true);router.refresh();}}/>:selection ? <ItemEditSheet key={selection.key} postId={postId} item={selection.item} box={selection.box} open={!drawing}
      color={outlineColor(selection.item ? Math.max(0, items.findIndex((item) => item.id === selection.item!.id)) : items.length)}
      onClose={() => setSelection(null)} onAdd={add}
      onDraw={photo ? () => { setOutlines(true); setDrawing(true); } : undefined}
      onSaved={() => { setSelection(null); setWaiting(true); router.refresh(); void fetch("/api/jobs/tick").catch(() => {}); }} /> : null}
  </Container>;
}
