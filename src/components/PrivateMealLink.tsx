'use client';
import {Icon} from '@/components/ui/Icon';
import {ActionButton} from '@/components/ui/ActionButton';
import {createAttributionSequence} from '@/lib/sharing/attribution-client';
import {abortSignals} from '@/lib/cancellation';
import {useCallback,useEffect,useLayoutEffect,useRef,useState} from 'react';
import {flushSync} from 'react-dom';
import {useLocale,useTranslations} from 'next-intl';
import {useRouter} from 'next/navigation';
import {Sheet} from '@/components/ui/Sheet';
import {copyPrivateLinkAndOpenMessages,mealShareTitle,nativePrivateMealShare,privateMealShareUrl,privateShareTargets,privateShareTargetUrl,type PrivateShareTarget} from '@/lib/sharing/share';
import type {MealVisibility} from '@/lib/social/visibility';
const clearShareDOM=(body:HTMLDivElement|null)=>{for(const link of body?.querySelectorAll('a[href]')??[])link.removeAttribute('href');for(const image of body?.querySelectorAll('img[src]')??[]){image.removeAttribute('src');image.removeAttribute('srcset');}};
type Details={visibility:MealVisibility;code:string;owner:boolean;caption:string;caption_no_name:string;food_names:string[];food_names_no_name:string[];photo_url:string|null};
export default function PrivateMealLink({postId,onOpening,className}:{postId:string;onOpening:()=>void;className:string}){
 const t=useTranslations('post.share'),locale=useLocale(),router=useRouter();
 const [attribution]=useState(()=>createAttributionSequence(fetch)),[prepared,setPrepared]=useState<{base:string;url:string;version:number}|null>(null),[attributionVersion,setAttributionVersion]=useState(0);
 const [copying,setCopying]=useState(false);
 const [open,setOpen]=useState(false),[details,setDetails]=useState<Details|null>(null),[secret,setSecret]=useState(''),[showName,setShowName]=useState(true),[busy,setBusy]=useState(false),[notice,setNotice]=useState<'copied'|'messagesCopied'|'failed'|'off'|null>(null),[confirmReplace,setConfirmReplace]=useState(false),[unconfirmed,setUnconfirmed]=useState(false),[confirmPhoto,setConfirmPhoto]=useState(false);
 const shareBody=useRef<HTMLDivElement>(null),photoLease=useRef('');
 const [photoState,setPhotoState]=useState<{source:string;file:File|null;preview:string;failed:boolean}|null>(null),running=useRef(false),mutationPending=useRef(false),inspecting=useRef(false),generation=useRef(0),linkUnknown=useRef(false);
 useEffect(()=>{const counter=generation;return()=>{counter.current++;};},[]);
 // UI retirement must not release custody of a write still awaiting its receipt.
 const retire=useCallback(()=>{
  clearShareDOM(shareBody.current);generation.current++;inspecting.current=false;running.current=mutationPending.current;
  attribution.clear();setPrepared(null);setSecret('');setDetails(null);setOpen(false);setBusy(false);setCopying(false);setNotice(null);
  setConfirmReplace(false);setConfirmPhoto(false);setPhotoState(null);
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
 useEffect(()=>{
  if(notice!=='copied')return;
  const timer=setTimeout(()=>setNotice(null),1500);
  return()=>clearTimeout(timer);
 },[notice,attributionVersion]);
 const close=()=>{if(busy&&!inspecting.current)return;retire();};
 const request=async(method:'GET'|'POST'|'PATCH',body?:object)=>{const response=await fetch('/api/social/'+postId+'/link',{method,cache:'no-store',signal:abortSignals.timeout(8000),...(body?{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});if(!response.ok)throw Error('Share request failed');const value=await response.json();if(typeof value.enabled!=='boolean'||(value.enabled&&((method!=='PATCH'&&!/^[A-Za-z0-9]{22}$/.test(value.secret))||typeof value.showName!=='boolean')))throw Error('Invalid share response');return value;};
 const inspect=async()=>{if(running.current||mutationPending.current)return;onOpening();running.current=true;inspecting.current=true;const current=++generation.current;setOpen(true);setPhotoState(null);setDetails(null);setSecret('');setNotice(null);setConfirmReplace(false);setConfirmPhoto(false);setUnconfirmed(false);setBusy(true);try{
  const response=await fetch('/api/social/'+postId+'/share',{cache:'no-store',signal:abortSignals.timeout(8000)});if(!response.ok)throw Error('Share unavailable');const value=await response.json();if(!['only_me','followers','everyone'].includes(value?.visibility)||!/^[2-9A-HJ-NP-Za-km-z]{8}$/.test(value.code)||typeof value.owner!=='boolean'||typeof value.caption!=='string'||typeof value.caption_no_name!=='string'||!Array.isArray(value.food_names)||!value.food_names.every((name:unknown)=>typeof name==='string')||!Array.isArray(value.food_names_no_name)||!value.food_names_no_name.every((name:unknown)=>typeof name==='string')||(value.photo_url!==null&&typeof value.photo_url!=='string'))throw Error('Invalid meal');
  if(generation.current!==current)return;if(!value.owner)throw Error('Owner required');setDetails(value);setShowName(value.showName!==false);
  const link=await request('GET');if(generation.current!==current)return;setSecret(link.enabled?link.secret:'');setShowName(link.showName!==false);linkUnknown.current=false;
 }catch{if(generation.current===current){setDetails(null);setSecret('');setNotice('failed');}}finally{if(generation.current===current){inspecting.current=false;running.current=false;setBusy(false);}}};
 const modify=async(kind:'replace'|'off'|'name',name=showName)=>{if(running.current||linkUnknown.current||!details?.owner)return;mutationPending.current=true;running.current=true;setBusy(true);setNotice(null);const current=generation.current;try{
  const value=kind==='replace'?await request('POST',{showName:name}):await request('PATCH',{enabled:kind!=='off',showName:name});if(generation.current!==current)return;
  if(kind==='replace')setSecret(value.secret);if(kind==='off'){setSecret('');setPhotoState(null);setNotice('off');}setShowName(name);setConfirmReplace(false);setConfirmPhoto(false);router.refresh();
 }catch{linkUnknown.current=true;if(generation.current===current){setUnconfirmed(true);setNotice('failed');}}finally{mutationPending.current=false;running.current=false;if(generation.current===current)setBusy(false);}};
 const url=details&&secret?privateMealShareUrl(secret):'';
 const attributionPending=Boolean(url)&&(!prepared||prepared.base!==url||prepared.version!==attributionVersion);
 const outbound=prepared?.base===url?prepared.url:attribution.latestUrl(url);
 // Prepare before the copy gesture. Consumption schedules a fresh token.
 useEffect(()=>{if(!open||!url)return;const scope=abortSignals.scope([],5000),current=generation.current;let live=true;
  void attribution.prepare(url,{kind:'meal',id:postId,private:true},scope.signal).then(next=>{if(live&&current===generation.current)setPrepared({base:url,url:next,version:attributionVersion});}).finally(()=>scope.dispose());
  return()=>{live=false;scope.abort();scope.dispose();};
 },[attribution,attributionVersion,open,postId,url]);
 const consumeAttribution=()=>{const current=outbound;setPrepared(null);setAttributionVersion(version=>version+1);return current;};
 const photoSource=open&&details?.photo_url?(secret?'/s/'+secret+'/photo/0':details.photo_url):'';
 const currentPhoto=photoSource&&photoState?.source===photoSource?photoState:null;
 const photo=currentPhoto?.file??null,preview=currentPhoto?.preview??'',photoFailed=currentPhoto?.failed??false,photoPending=Boolean(photoSource&&!currentPhoto);
 // Synchronize the external photo request; its result owns resource state.
 // Closing or replacing the link discards the previous preview.
 useEffect(()=>{if(!photoSource)return;const pending=abortSignals.scope([],8000),current=generation.current;let live=true,objectUrl='';
  void fetch(photoSource,{cache:'no-store',signal:pending.signal}).then(async response=>{if(!response.ok)throw Error();const blob=await response.blob();if(!['image/webp','image/jpeg','image/png'].includes(blob.type)||blob.size<=0||blob.size>8*1024**2)throw Error();if(!live||current!==generation.current)return;const file=new File([blob],'meal.'+(blob.type==='image/jpeg'?'jpg':blob.type==='image/png'?'png':'webp'),{type:blob.type});objectUrl=URL.createObjectURL(file);photoLease.current=objectUrl;setPhotoState({source:photoSource,file,preview:objectUrl,failed:false});}).catch(()=>{if(live&&current===generation.current)setPhotoState({source:photoSource,file:null,preview:'',failed:true});}).finally(()=>pending.dispose());
  return()=>{live=false;pending.abort();if(objectUrl&&photoLease.current===objectUrl){URL.revokeObjectURL(objectUrl);photoLease.current='';}};
 },[photoSource]);
 const shareAction=async(action:(address:string)=>Promise<'shared'|'copied'|'cancelled'>,isCopy=false)=>{if(!url||attributionPending||busy||running.current||linkUnknown.current)return;const current=generation.current;running.current=true;setBusy(true);setCopying(isCopy);setNotice(null);try{const address=consumeAttribution();const result=await action(address);if(generation.current===current&&result==='copied')setNotice(isCopy?'copied':'messagesCopied');}catch{if(generation.current===current)setNotice('failed');}finally{if(generation.current===current){running.current=false;setBusy(false);setCopying(false);}}};
 const copy=()=>shareAction(async address=>{await navigator.clipboard.writeText(address);return 'copied';},true);
 const messages=()=>shareAction(address=>copyPrivateLinkAndOpenMessages(address,t('sharedMeal'),ios,navigator.clipboard,address=>window.location.assign(address)));
 const more=(sendPhoto=false)=>{if(photoPending)return;return shareAction(address=>nativePrivateMealShare(address,t('sharedMeal'),sendPhoto?photo:null,navigator));};
 let fileSharing=false;
 try{fileSharing=Boolean(photo&&typeof navigator!=='undefined'&&navigator.canShare?.({files:[photo]}));}catch{/* Keep the link-only action. */}
 const labels:Record<PrivateShareTarget,string>={messages:t('shareMessages'),whatsapp:'WhatsApp',copy:t('copyLink'),line:'LINE'};
 const ios=typeof navigator!=='undefined'&&(/iPad|iPhone|iPod/.test(navigator.userAgent)||/Macintosh/.test(navigator.userAgent)&&navigator.maxTouchPoints>1);
 const transportBlocked=busy||unconfirmed||attributionPending;
 return <><button type="button" className={className} onClick={()=>void inspect()}>{t('createShareLink')}</button><Sheet modal open={open} onClose={close} label={t('createShareLink')} panelStyle={{paddingBottom:'calc(24px + env(safe-area-inset-bottom))',overscrollBehavior:'contain'}}><div ref={shareBody} className="flex shrink-0 flex-col gap-sheet-gap">
 <h2 className="text-sheet-head">{t('createShareLink')}</h2>
 {details&&<>
  <div className="mb-3 overflow-hidden rounded-card bg-card">{preview?<img src={preview} alt="" width={640} height={480} className="max-h-[240px] w-full object-contain"/>:photoPending?<p role="status" className="p-3 text-detail">{t('preparingSharePhoto')}</p>:null}<p className="p-3 text-body">{!showName?mealShareTitle(details.caption_no_name,details.food_names_no_name):mealShareTitle(details.caption,details.food_names)}</p></div>
   <label className="flex min-h-tap items-center gap-3"><input type="checkbox" checked={showName} disabled={busy||unconfirmed} onChange={event=>{if(running.current||linkUnknown.current)return;const value=event.target.checked;if(secret)void modify('name',value);else setShowName(value);}}/>{t('showMyName')}</label><p className="text-meta text-muted">{t('nameHidingNotice')}</p>
   {!secret?<><p className="text-detail">{t(showName?'createWithNameNotice':'createWithoutNameNotice')}</p><button type="button" disabled={busy||unconfirmed} className="min-h-tap underline" onClick={()=>void modify('replace')}>{t('createShareLink')}</button></>:<div className="flex flex-wrap gap-4"><span className="self-center text-detail">{t('sharedByLink')}</span><button type="button" disabled={busy||unconfirmed} className="min-h-tap underline" onClick={()=>void modify('off')}>{t('turnLinkOff')}</button><button type="button" disabled={busy||unconfirmed} className="min-h-tap underline" onClick={()=>{if(!running.current&&!linkUnknown.current)setConfirmReplace(true);}}>{t('replaceShareLink')}</button></div>}
   {confirmReplace&&<div className="rounded-card border border-line p-3"><p className="text-detail">{t('replaceLinkWarning')}</p><button type="button" disabled={busy||unconfirmed} className="min-h-tap underline" onClick={()=>void modify('replace')}>{t('confirmReplaceLink')}</button><button type="button" disabled={busy||unconfirmed} className="ml-4 min-h-tap underline" onClick={()=>setConfirmReplace(false)}>{t('cancelShare')}</button></div>}
  {url&&<>
   <div className="my-3 flex flex-wrap gap-2" aria-label={t('shareMeal')}>
    {privateShareTargets(locale).map(target=>target==='copy'?<ActionButton key={target} variant="plain" pending={copying} disabled={!copying&&transportBlocked}
      done={notice==='copied'} doneLabel={<><Icon name="check" size={14}/>{t('linkCopied')}</>} busyLabel={t('loading')}
      className="min-h-12 min-w-11 border border-line px-5 active:bg-[#EFECE6]" onClick={()=>void copy()}>{labels.copy}</ActionButton>:
    target==='messages'?
      <button key={target} type="button" disabled={transportBlocked} className="min-h-tap rounded-field border border-line px-4" onClick={()=>void messages()}>{labels[target]}</button>:
      <a key={target} href={privateShareTargetUrl(target,outbound,t('sharedMeal'))} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer"
        aria-disabled={transportBlocked} tabIndex={transportBlocked?-1:0}
        onClick={event=>{if(transportBlocked||running.current||linkUnknown.current)event.preventDefault();else consumeAttribution();}}
        className={'flex min-h-tap items-center rounded-field border border-line px-4 '+(transportBlocked?'pointer-events-none opacity-50':'')}>{labels[target]}</a>)}
   </div>
   <p className="text-meta text-muted">{t('messagesCopiesLink')}</p>
   <button type="button" disabled={transportBlocked||photoPending} className="min-h-tap underline" onClick={()=>void more()}>{t('instagramMore')}</button>
   <p className="text-meta text-muted">{t('moreLinkOnly')}</p>
   {fileSharing&&<button type="button" disabled={transportBlocked||photoPending} className="min-h-tap underline" onClick={()=>{if(!running.current&&!linkUnknown.current)setConfirmPhoto(true);}}>{t('sendPhotoItself')}</button>}
   {confirmPhoto&&<div className="rounded-card border border-line p-3"><p className="text-detail">{t('photoCannotBeRecalled')}</p>
    <button type="button" disabled={transportBlocked||photoPending||!photo} className="min-h-tap underline" onClick={()=>{setConfirmPhoto(false);void more(true);}}>{t('confirmSendPhoto')}</button>
    <button type="button" disabled={transportBlocked} className="ml-4 min-h-tap underline" onClick={()=>setConfirmPhoto(false)}>{t('cancelShare')}</button>
   </div>}
   {photoFailed&&<p role="status" className="text-detail">{t('sharePhotoUnavailable')}</p>}
  </>}
  <div className="text-detail"><p>{t('linkAudienceNotice')}</p><p className="mt-2">{t('linkRetainedCopyNotice')}</p><p className="mt-2">{t('linkRecopyNotice')}</p></div>
 </>}
 {!copying&&(busy||attributionPending)&&<p role="status" className="text-detail text-muted">{t('loading')}</p>}{notice&&notice!=='copied'&&<p role={notice==='failed'?'alert':'status'} className="text-detail">{t(notice==='messagesCopied'?'linkCopied':notice==='off'?'shareLinkOff':'shareFailed')}</p>}
 </div></Sheet></>;
}
