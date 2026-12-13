'use client';
import {createAttributionSequence} from '@/lib/sharing/attribution-client';
import {abortSignals} from '@/lib/cancellation';
import {useCallback,useEffect,useLayoutEffect,useRef,useState} from 'react';
import {flushSync} from 'react-dom';
import {useLocale,useTranslations} from 'next-intl';
import {useRouter} from 'next/navigation';
import {ActionButton} from '@/components/ui/ActionButton';
import {Icon} from '@/components/ui/Icon';
import {Sheet} from '@/components/ui/Sheet';
import {mealShareTitle,mealShareUrl,privateMealShareUrl,shareTargets,shareTargetUrl,nativeMealShare,copyLinkAndOpenMessages,type ShareTarget} from '@/lib/sharing/share';
import {saveMealAudience,needsPublicConfirmation} from '@/lib/sharing/audience';
import type {MealVisibility} from '@/lib/social/visibility';
const clearShareDOM=(body:HTMLDivElement|null)=>{for(const link of body?.querySelectorAll('a[href]')??[])link.removeAttribute('href');for(const image of body?.querySelectorAll('img[src]')??[]){image.removeAttribute('src');image.removeAttribute('srcset');}};
type Details={visibility:MealVisibility;code:string;owner:boolean;caption:string;caption_no_name:string;food_names:string[];food_names_no_name:string[];has_photo:boolean};
export default function MealShare({postId,owner=false}:{postId:string;owner?:boolean}){return owner?<MealSharePanel key={postId} postId={postId}/>:null;}
function MealSharePanel({postId}:{postId:string}){
 const t=useTranslations('post.share'),locale=useLocale(),router=useRouter();
 const [attribution]=useState(()=>createAttributionSequence(fetch)),[prepared,setPrepared]=useState<{base:string;url:string;version:number}|null>(null),[attributionVersion,setAttributionVersion]=useState(0);
 const [open,setOpen]=useState(false),[details,setDetails]=useState<Details|null>(null),[privateMode,setPrivateMode]=useState(false),[secret,setSecret]=useState(''),[showName,setShowName]=useState(true),[busy,setBusy]=useState(false),[notice,setNotice]=useState<'copied'|'failed'|'off'|null>(null),[confirmReplace,setConfirmReplace]=useState(false),[confirmPhoto,setConfirmPhoto]=useState(false);
 const [copyPending,setCopyPending]=useState(false),[copyDone,setCopyDone]=useState(false);
 const copyTimer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
 const [entryTip,setEntryTip]=useState(false),entryTimer=useRef<ReturnType<typeof setTimeout>|null>(null),longPress=useRef(false),completedEntryPointer=useRef<string|null>(null),entryRoot=useRef<HTMLSpanElement>(null),entryPointer=useRef<{id:number;x:number;y:number;kind:string}|null>(null);
 const cancelEntryTimer=()=>{if(entryTimer.current!==null)clearTimeout(entryTimer.current);entryTimer.current=null;};
 const cancelEntryGesture=()=>{cancelEntryTimer();entryPointer.current=null;longPress.current=false;completedEntryPointer.current=null;setEntryTip(false);};
 useEffect(()=>{if(!entryTip)return;const dismiss=()=>{if(entryTimer.current!==null)clearTimeout(entryTimer.current);entryTimer.current=null;entryPointer.current=null;longPress.current=false;completedEntryPointer.current=null;setEntryTip(false);};const outside=(event:PointerEvent)=>{if(!entryRoot.current?.contains(event.target as Node))dismiss();};const key=(event:KeyboardEvent)=>{if(event.key==='Escape')dismiss();};document.addEventListener('pointerdown',outside,true);document.addEventListener('keydown',key,true);return()=>{document.removeEventListener('pointerdown',outside,true);document.removeEventListener('keydown',key,true);};},[entryTip]);
 const [confirmPublic,setConfirmPublic]=useState(false),[audienceSaved,setAudienceSaved]=useState(false),[audienceFailed,setAudienceFailed]=useState(false);
 const shareBody=useRef<HTMLDivElement>(null),photoLease=useRef('');
 const [photoState,setPhotoState]=useState<{source:string;file:File|null;preview:string;failed:boolean}|null>(null),running=useRef(false),mutationPending=useRef(false),inspecting=useRef(false),generation=useRef(0),audienceUnknown=useRef(false);
 useEffect(()=>{const counter=generation;return()=>{counter.current++;cancelEntryTimer();clearTimeout(copyTimer.current);};},[]);
 // UI retirement must not release custody of a write still awaiting its receipt.
 const retire=useCallback(()=>{
  clearShareDOM(shareBody.current);generation.current++;inspecting.current=false;running.current=mutationPending.current;
  clearTimeout(copyTimer.current);setCopyDone(false);setCopyPending(false);
  attribution.clear();setPrepared(null);setSecret('');setDetails(null);setOpen(false);setBusy(false);setNotice(null);
  setConfirmReplace(false);setConfirmPhoto(false);setConfirmPublic(false);setPhotoState(null);
  if(photoLease.current){URL.revokeObjectURL(photoLease.current);photoLease.current='';}
 },[attribution]);
 useLayoutEffect(()=>{
  if(!open)return;
  const body=shareBody.current,here=new URL(window.location.href);
  const leave=()=>flushSync(retire);
  const click=(event:MouseEvent)=>{
   if(event.defaultPrevented||event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
   const link=event.target instanceof Element?event.target.closest<HTMLAnchorElement>('a[href]'):null;
   if(!link||link.hasAttribute('download')||link.target&&link.target!=='_self')return;
   const next=new URL(link.href,here);if(next.origin===here.origin&&(next.pathname!==here.pathname||next.search!==here.search))leave();
  };
  const pop=()=>{const next=new URL(window.location.href);if(next.pathname!==here.pathname||next.search!==here.search)leave();};
  document.addEventListener('click',click,true);window.addEventListener('popstate',pop,true);window.addEventListener('pagehide',leave);
  return()=>{document.removeEventListener('click',click,true);window.removeEventListener('popstate',pop,true);window.removeEventListener('pagehide',leave);clearShareDOM(body);retire();};
 },[open,retire]);
 const close=()=>{if(busy&&!inspecting.current)return;retire();};
 const request=async(method:'GET'|'POST'|'PATCH',body?:object)=>{const response=await fetch('/api/social/'+postId+'/link',{method,cache:'no-store',signal:abortSignals.timeout(8000),...(body?{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});if(!response.ok)throw Error('Share request failed');const value=await response.json();if(typeof value.enabled!=='boolean'||(value.enabled&&((method!=='PATCH'&&!/^[A-Za-z0-9]{22}$/.test(value.secret))||typeof value.showName!=='boolean')))throw Error('Invalid share response');return value;};
 const inspect=async()=>{if(running.current||mutationPending.current)return;running.current=true;inspecting.current=true;const current=++generation.current;setOpen(true);setPhotoState(null);setDetails(null);setSecret('');setNotice(null);setConfirmReplace(false);setConfirmPhoto(false);setConfirmPublic(false);setAudienceSaved(false);setAudienceFailed(false);setBusy(true);try{
  const response=await fetch('/api/social/'+postId+'/share',{cache:'no-store',signal:abortSignals.timeout(8000)});if(!response.ok)throw Error('Share unavailable');const value=await response.json();if(!['only_me','followers','everyone'].includes(value?.visibility)||!/^[2-9A-HJ-NP-Za-km-z]{8}$/.test(value.code)||typeof value.owner!=='boolean'||typeof value.caption!=='string'||typeof value.caption_no_name!=='string'||!Array.isArray(value.food_names)||!value.food_names.every((name:unknown)=>typeof name==='string')||!Array.isArray(value.food_names_no_name)||!value.food_names_no_name.every((name:unknown)=>typeof name==='string')||typeof value.has_photo!=='boolean')throw Error('Invalid meal');
  if(generation.current!==current)return;if(!value.owner)throw Error('Owner required');setDetails(value);setPrivateMode(value.visibility!=='everyone');setShowName(value.showName!==false);
  if(value.owner){const link=await request('GET');if(generation.current!==current)return;setSecret(link.enabled?link.secret:'');setShowName(link.showName!==false);}audienceUnknown.current=false;setAudienceFailed(false);
 }catch{if(generation.current===current){setDetails(null);setSecret('');setNotice('failed');}}finally{if(generation.current===current){inspecting.current=false;running.current=false;setBusy(false);}}};
 const modify=async(kind:'replace'|'off'|'name',name=showName)=>{if(running.current||audienceUnknown.current||!details?.owner)return;mutationPending.current=true;running.current=true;setBusy(true);setNotice(null);clearTimeout(copyTimer.current);setCopyDone(false);const current=generation.current;try{
  const value=kind==='replace'?await request('POST',{showName:name}):await request('PATCH',{enabled:kind!=='off',showName:name});if(generation.current!==current)return;
  if(kind==='replace')setSecret(value.secret);if(kind==='off'){setSecret('');setConfirmPhoto(false);setPhotoState(null);setNotice('off');}setShowName(name);setConfirmReplace(false);router.refresh();
 }catch{audienceUnknown.current=true;if(generation.current===current){setNotice('failed');setAudienceFailed(true);}}finally{mutationPending.current=false;running.current=false;if(generation.current===current)setBusy(false);}};
 const saveAudience=async(next:MealVisibility)=>{if(running.current||audienceUnknown.current||!details?.owner||next===details.visibility)return;mutationPending.current=true;running.current=true;setBusy(true);setAudienceSaved(false);setAudienceFailed(false);setNotice(null);const current=generation.current;try{
  const visibility=await saveMealAudience(postId,next,fetch,abortSignals.timeout(8000));if(generation.current!==current)return;
  setDetails({...details,visibility});setPrivateMode(visibility!=='everyone');setPhotoState(null);setConfirmPhoto(false);setConfirmReplace(false);setConfirmPublic(false);setAudienceSaved(true);router.refresh();
 }catch{audienceUnknown.current=true;if(generation.current===current){setAudienceFailed(true);setConfirmPublic(false);setConfirmReplace(false);setConfirmPhoto(false);}}finally{mutationPending.current=false;running.current=false;if(generation.current===current)setBusy(false);}};
 const chooseAudience=(next:MealVisibility)=>{if(busy||running.current||audienceUnknown.current||!details?.owner)return;if(next===details.visibility)return;setAudienceSaved(false);setAudienceFailed(false);if(needsPublicConfirmation(details.visibility,next)){setConfirmPublic(true);return;}setConfirmPublic(false);void saveAudience(next);};
 const url=details&&!audienceFailed?(privateMode?(secret?privateMealShareUrl(secret):''):details.visibility==='everyone'?mealShareUrl(details.code):''):'';
 const attributionPending=Boolean(url)&&(!prepared||prepared.base!==url||prepared.version!==attributionVersion);
 const outbound=prepared?.base===url?prepared.url:attribution.latestUrl(url);
 // Prepare before the tap so clipboard, SMS and native share keep their user
 // gesture. Consumption schedules a fresh token while existing controls wait.
 useEffect(()=>{if(!open||!url)return;const scope=abortSignals.scope([],5000),current=generation.current;let live=true;
  void attribution.prepare(url,{kind:'meal',id:postId,private:privateMode},scope.signal).then(next=>{if(live&&current===generation.current)setPrepared({base:url,url:next,version:attributionVersion});}).finally(()=>scope.dispose());
  return()=>{live=false;scope.abort();scope.dispose();};
 },[attribution,attributionVersion,open,postId,privateMode,url]);
 const consumeAttribution=()=>{const current=outbound;setPrepared(null);setAttributionVersion(version=>version+1);return current;};
 const photoSource=open&&details?.has_photo?(privateMode&&secret?'/s/'+secret+'/photo/0':'/api/social/'+postId+'/photo/0'):'';
 const currentPhoto=photoSource&&photoState?.source===photoSource?photoState:null;
 const photo=currentPhoto?.file??null,preview=currentPhoto?.preview??'',photoFailed=currentPhoto?.failed??false,photoPending=Boolean(photoSource&&!currentPhoto);
 // Synchronize the external photo request; its result owns resource state.
 // Gesture handlers discard old resources before changing mode or reopening.
 useEffect(()=>{if(!photoSource)return;const pending=abortSignals.scope([],8000),current=generation.current;let live=true,objectUrl='';
  void fetch(photoSource,{cache:'no-store',signal:pending.signal}).then(async response=>{if(!response.ok)throw Error();const blob=await response.blob();if(!['image/webp','image/jpeg','image/png'].includes(blob.type)||blob.size<=0||blob.size>8*1024**2)throw Error();if(!live||current!==generation.current)return;const file=new File([blob],'meal.'+(blob.type==='image/jpeg'?'jpg':blob.type==='image/png'?'png':'webp'),{type:blob.type});objectUrl=URL.createObjectURL(file);photoLease.current=objectUrl;setPhotoState({source:photoSource,file,preview:objectUrl,failed:false});}).catch(()=>{if(live&&current===generation.current)setPhotoState({source:photoSource,file:null,preview:'',failed:true});}).finally(()=>pending.dispose());
  return()=>{live=false;pending.abort();if(objectUrl&&photoLease.current===objectUrl){URL.revokeObjectURL(objectUrl);photoLease.current='';}};
 },[photoSource]);
 const setTransportMode=(privateLink:boolean)=>{if(running.current||audienceUnknown.current)return;clearTimeout(copyTimer.current);setCopyDone(false);setPhotoState(null);setPrivateMode(privateLink);setConfirmReplace(false);setConfirmPhoto(false);};
 const shareAction=async(action:(address:string)=>Promise<'shared'|'copied'|'copied-inline'|'cancelled'>)=>{if(!url||attributionPending||busy||running.current||audienceUnknown.current)return;const current=generation.current;running.current=true;setBusy(true);setNotice(null);try{const address=consumeAttribution();const result=await action(address);if(generation.current===current&&result==='copied')setNotice('copied');}catch{if(generation.current===current)setNotice('failed');}finally{if(generation.current===current){running.current=false;setBusy(false);}}};
 const copy=()=>shareAction(async address=>{
  const current=generation.current;
  setCopyPending(true);
  try{
   await navigator.clipboard.writeText(address);
   if(generation.current===current){
    clearTimeout(copyTimer.current);
    setCopyDone(true);
    copyTimer.current=setTimeout(()=>setCopyDone(false),1500);
   }
   // Copy link shows its own "Link copied" state, so no separate notice.
   return 'copied-inline';
  }finally{if(generation.current===current)setCopyPending(false);}
 });
 const messages=()=>shareAction(address=>copyLinkAndOpenMessages(address,t('sharedMeal'),privateMode,ios,navigator.clipboard,address=>window.location.assign(address)));
 const more=(sendPhoto=!privateMode)=>{if(photoPending)return;return shareAction(address=>nativeMealShare(address,t('sharedMeal'),sendPhoto?photo:null));};
 let fileSharing=false;try{fileSharing=Boolean(photo&&typeof navigator!=='undefined'&&navigator.canShare?.({files:[photo]}));}catch{/* Unsupported file sharing is stated as link-only. */}
 const labels:Record<ShareTarget,string>={messages:t('shareMessages'),whatsapp:'WhatsApp',copy:t('copyLink'),x:'X',facebook:'Facebook',line:'LINE'};
 const ios=typeof navigator!=='undefined'&&(/iPad|iPhone|iPod/.test(navigator.userAgent)||/Macintosh/.test(navigator.userAgent)&&navigator.maxTouchPoints>1);
 return <><span ref={entryRoot} className="relative inline-flex shrink-0"><button type="button" className="flex size-11 shrink-0 items-center justify-center text-[#1A1917]" aria-label={t('shareMeal')} onPointerDown={event=>{cancelEntryTimer();longPress.current=false;completedEntryPointer.current=null;entryPointer.current=null;if(event.button!==0)return;entryPointer.current={id:event.pointerId,x:event.clientX,y:event.clientY,kind:event.pointerType};entryTimer.current=setTimeout(()=>{longPress.current=true;setEntryTip(true);},500);}} onPointerUp={()=>{cancelEntryTimer();const kind=entryPointer.current?.kind;if(longPress.current&&(kind==='touch'||kind==='pen'))completedEntryPointer.current=kind;}} onPointerCancel={cancelEntryGesture} onPointerMove={event=>{const start=entryPointer.current;if(start&&event.pointerId===start.id&&Math.hypot(event.clientX-start.x,event.clientY-start.y)>10)cancelEntryGesture();}} onPointerLeave={event=>{if(completedEntryPointer.current===event?.pointerType)return;cancelEntryGesture();}} onBlur={cancelEntryGesture} onContextMenu={event=>{event.preventDefault();cancelEntryTimer();const kind=(event.nativeEvent as PointerEvent|undefined)?.pointerType??entryPointer.current?.kind;longPress.current=kind==='touch'||kind==='pen';setEntryTip(true);}} onClick={event=>{cancelEntryTimer();setEntryTip(false);entryPointer.current=null;const suppress=longPress.current&&(event?.detail??0)>0;longPress.current=false;completedEntryPointer.current=null;if(suppress)return;void inspect();}}><svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M7 9H4v12h16V9h-3M12 15V2m-4 4 4-4 4 4"/></svg></button>{entryTip&&<span role="tooltip" className="pointer-events-none absolute right-0 top-full z-10 whitespace-nowrap rounded-field bg-text px-3 py-2 text-detail text-surface">{t('shareMeal')}</span>}</span><Sheet modal open={open} onClose={close} label={t('shareTitle')} panelStyle={{paddingBottom:'calc(24px + env(safe-area-inset-bottom))',overscrollBehavior:'contain'}}><div ref={shareBody} className="flex shrink-0 flex-col gap-sheet-gap">
 <h2 className="text-sheet-head">{t('shareTitle')}</h2>
 {details&&<>
  <div className="mb-3 overflow-hidden rounded-card bg-card">{preview?<img src={preview} alt="" width={640} height={480} className="max-h-[240px] w-full object-contain"/>:photoPending?<p role="status" className="p-3 text-detail">{t('preparingSharePhoto')}</p>:null}<p className="p-3 text-body">{privateMode&&!showName?mealShareTitle(details.caption_no_name,details.food_names_no_name):mealShareTitle(details.caption,details.food_names)}</p></div>
  {details.owner&&<div className="border-b border-line pb-3"><fieldset disabled={busy||audienceFailed} aria-label={t('audienceLabel')}><legend className="text-detail">{t('audienceSummary',{level:t(`audience.${details.visibility}`)})} {audienceSaved&&<span role="status">{t('audienceSaved')}</span>}</legend><div className="flex flex-wrap gap-2">{(['everyone','followers','only_me'] as const).map(level=><button key={level} type="button" aria-pressed={details.visibility===level} disabled={busy||audienceFailed} className="min-h-tap rounded-field border border-line px-3 text-detail" onClick={()=>chooseAudience(level)}>{t(`audience.${level}`)}</button>)}</div></fieldset>{audienceFailed&&<p role="alert" className="text-detail">{t('audienceFailed')}</p>}{confirmPublic&&<div role="group" aria-label={t('makePublicTitle')} className="mt-2 rounded-card border border-line p-3"><p className="text-detail">{t('makePublicTitle')}</p><button type="button" disabled={busy||audienceFailed} className="min-h-tap underline" onClick={()=>void saveAudience('everyone')}>{t('makePublic')}</button><button type="button" disabled={busy||audienceFailed} className="ml-4 min-h-tap underline" onClick={()=>setConfirmPublic(false)}>{t('cancelShare')}</button></div>}</div>}
  {details.visibility==='everyone'&&<div className="flex flex-wrap gap-2"><button type="button" disabled={busy||audienceFailed} aria-pressed={!privateMode} className="min-h-tap underline" onClick={()=>setTransportMode(false)}>{t('publicMealLink')}</button>{details.owner&&<button type="button" disabled={busy||audienceFailed} aria-pressed={privateMode} className="min-h-tap underline" onClick={()=>setTransportMode(true)}>{t('shareByLink')}</button>}</div>}
  {privateMode&&details.owner?<>
   <label className="flex min-h-tap items-center gap-3"><input type="checkbox" checked={showName} disabled={busy||audienceFailed} onChange={event=>{if(running.current||audienceUnknown.current)return;const value=event.target.checked;if(secret)void modify('name',value);else setShowName(value);}}/>{t('showMyName')}</label><p className="text-meta text-muted">{t('nameHidingNotice')}</p>
   {!secret?<><p className="text-detail">{t(showName?'createWithNameNotice':'createWithoutNameNotice')}</p><button type="button" disabled={busy||audienceFailed} className="min-h-tap underline" onClick={()=>void modify('replace')}>{t('createShareLink')}</button></>:<div className="flex flex-wrap gap-4"><span className="self-center text-detail">{t('sharedByLink')}</span><button type="button" disabled={busy||audienceFailed} className="min-h-tap underline" onClick={()=>void modify('off')}>{t('turnLinkOff')}</button><button type="button" disabled={busy||audienceFailed} className="min-h-tap underline" onClick={()=>{if(!running.current&&!audienceUnknown.current)setConfirmReplace(true);}}>{t('replaceShareLink')}</button></div>}
   {confirmReplace&&<div className="rounded-card border border-line p-3"><p className="text-detail">{t('replaceLinkWarning')}</p><button type="button" disabled={busy||audienceFailed} className="min-h-tap underline" onClick={()=>void modify('replace')}>{t('confirmReplaceLink')}</button><button type="button" disabled={busy||audienceFailed} className="ml-4 min-h-tap underline" onClick={()=>setConfirmReplace(false)}>{t('cancelShare')}</button></div>}
  </>:privateMode?<p className="text-detail">{t('onlyOwnerCanSharePrivate')}</p>:null}
  {url&&<><div className="my-3 flex flex-wrap gap-2" aria-label={t('shareMeal')}>{shareTargets(locale,privateMode).map(target=>target==='copy'?<ActionButton key={target} variant="secondary" busyLabel={t('loading')} pending={copyPending} done={copyDone}
      doneLabel={<><Icon name="check" size={16}/>{t('linkCopied')}</>} disabled={busy&&!copyPending||audienceFailed||attributionPending}
      onClick={()=>void copy()}>{labels[target]}</ActionButton>:target==='messages'?<button key={target} type="button" disabled={busy||audienceFailed||attributionPending} className="min-h-tap rounded-field border border-line px-4" onClick={()=>void messages()}>{labels[target]}</button>:<a key={target} href={shareTargetUrl(target,outbound,t('sharedMeal'),privateMode,ios)} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" aria-disabled={busy||audienceFailed||attributionPending} tabIndex={busy||attributionPending?-1:0} onClick={event=>{if(busy||running.current||audienceUnknown.current||attributionPending)event.preventDefault();else consumeAttribution();}} className={'flex min-h-tap items-center rounded-field border border-line px-4 '+(busy||attributionPending?'pointer-events-none opacity-50':'')}>{labels[target]}</a>)}</div>
   <p className="text-meta text-muted">{t('messagesCopiesLink')}</p><button type="button" disabled={busy||audienceFailed||photoPending||attributionPending} className="min-h-tap underline" onClick={()=>void more()}>{t('instagramMore')}</button><p className="text-meta text-muted">{fileSharing&&!privateMode?t('moreSharesPhoto'):t('moreLinkOnly')}</p>{privateMode&&fileSharing&&<button type="button" disabled={busy||audienceFailed||photoPending||attributionPending} className="min-h-tap underline" onClick={()=>{if(!running.current&&!audienceUnknown.current)setConfirmPhoto(true);}}>{t('sendPhotoItself')}</button>}{privateMode&&Boolean(secret)&&confirmPhoto&&<div className="rounded-card border border-line p-3"><p className="text-detail">{t('photoCannotBeRecalled')}</p><button type="button" disabled={busy||audienceFailed||photoPending||!photo||attributionPending} className="min-h-tap underline" onClick={()=>{setConfirmPhoto(false);void more(true);}}>{t('confirmSendPhoto')}</button><button type="button" disabled={busy||audienceFailed||attributionPending} className="ml-4 min-h-tap underline" onClick={()=>setConfirmPhoto(false)}>{t('cancelShare')}</button></div>}{photoFailed&&<p role="status" className="text-detail">{t('sharePhotoUnavailable')}</p>}
  </>}
  {privateMode&&details.owner?<div className="text-detail"><p>{t('linkAudienceNotice')}</p><p className="mt-2">{t('linkRetainedCopyNotice')}</p><p className="mt-2">{t('linkRecopyNotice')}</p></div>:!privateMode?<p className="text-detail">{t('publicMealLinkNotice')}</p>:null}
 </>}
 {(busy&&!copyPending||attributionPending)&&<p role="status" className="text-detail text-muted">{t('loading')}</p>}{notice&&<p role={notice==='failed'?'alert':'status'} className="text-detail">{t(notice==='copied'?'linkCopied':notice==='off'?'shareLinkOff':'shareFailed')}</p>}
 </div></Sheet></>;
}
