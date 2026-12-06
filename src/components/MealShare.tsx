'use client';
import {useEffect,useRef,useState} from 'react';
import {useLocale,useTranslations} from 'next-intl';
import {useRouter} from 'next/navigation';
import {Sheet} from '@/components/ui/Sheet';
import {mealShareUrl,privateMealShareUrl,shareTargets,shareTargetUrl,nativeMealShare,type ShareTarget} from '@/lib/sharing/share';
import type {MealVisibility} from '@/lib/social/visibility';
type Details={visibility:MealVisibility;code:string;owner:boolean;caption:string;has_photo:boolean};
export default function MealShare({postId}:{postId:string;owner?:boolean}){
 const t=useTranslations('social'),locale=useLocale(),router=useRouter();
 const [open,setOpen]=useState(false),[details,setDetails]=useState<Details|null>(null),[privateMode,setPrivateMode]=useState(false),[secret,setSecret]=useState(''),[showName,setShowName]=useState(true),[busy,setBusy]=useState(false),[notice,setNotice]=useState<'copied'|'failed'|'off'|null>(null),[confirmReplace,setConfirmReplace]=useState(false);
 const [photo,setPhoto]=useState<File|null>(null),[preview,setPreview]=useState(''),[photoPending,setPhotoPending]=useState(false),[photoFailed,setPhotoFailed]=useState(false),running=useRef(false),generation=useRef(0);
 useEffect(()=>{generation.current++;setOpen(false);setDetails(null);setSecret('');setPhoto(null);setPreview('');running.current=false;return()=>{generation.current++;};},[postId]);
 const close=()=>{if(busy)return;generation.current++;setOpen(false);setSecret('');setConfirmReplace(false);};
 const request=async(method:'GET'|'POST'|'PATCH',body?:object)=>{const response=await fetch('/api/social/'+postId+'/link',{method,cache:'no-store',signal:AbortSignal.timeout(8000),...(body?{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});if(!response.ok)throw Error('Share request failed');const value=await response.json();if(typeof value.enabled!=='boolean'||(value.enabled&&(!/^[A-Za-z0-9]{22}$/.test(value.secret)||typeof value.showName!=='boolean')))throw Error('Invalid share response');return value;};
 const inspect=async()=>{if(running.current)return;running.current=true;const current=++generation.current;setOpen(true);setDetails(null);setSecret('');setNotice(null);setConfirmReplace(false);setBusy(true);try{
  const response=await fetch('/api/social/'+postId+'/share',{cache:'no-store',signal:AbortSignal.timeout(8000)});if(!response.ok)throw Error('Share unavailable');const value=await response.json();if(!['only_me','followers','everyone'].includes(value?.visibility)||!/^[2-9A-HJ-NP-Za-km-z]{8}$/.test(value.code)||typeof value.owner!=='boolean'||typeof value.caption!=='string'||typeof value.has_photo!=='boolean')throw Error('Invalid meal');
  if(generation.current!==current)return;setDetails(value);setPrivateMode(value.visibility!=='everyone');setShowName(value.showName!==false);
  if(value.owner){const link=await request('GET');if(generation.current!==current)return;setSecret(link.enabled?link.secret:'');setShowName(link.showName!==false);}
 }catch{if(generation.current===current){setDetails(null);setSecret('');setNotice('failed');}}finally{if(generation.current===current){running.current=false;setBusy(false);}}};
 const modify=async(kind:'replace'|'off'|'name',name=showName)=>{if(running.current||!details?.owner)return;running.current=true;setBusy(true);setNotice(null);const current=generation.current;try{
  const value=kind==='replace'?await request('POST',{showName:name}):await request('PATCH',{enabled:kind!=='off',showName:name});if(generation.current!==current)return;
  if(kind==='replace')setSecret(value.secret);if(kind==='off'){setSecret('');setNotice('off');}setShowName(name);setConfirmReplace(false);router.refresh();
 }catch{if(generation.current===current)setNotice('failed');}finally{if(generation.current===current){running.current=false;setBusy(false);}}};
 const url=details?(privateMode?(secret?privateMealShareUrl(secret):''):details.visibility==='everyone'?mealShareUrl(details.code):''):'';
 // Fetch the meal PHOTO before the More gesture. Stored card.png is never used.
 useEffect(()=>{setPhoto(null);setPreview('');setPhotoFailed(false);if(!open||!url||!details?.has_photo){setPhotoPending(false);return;}const abort=new AbortController();let live=true,objectUrl='';setPhotoPending(true);
  const source=privateMode?'/s/'+secret+'/photo/0':'/api/social/'+postId+'/photo/0';
  void fetch(source,{cache:'no-store',signal:AbortSignal.any([abort.signal,AbortSignal.timeout(8000)])}).then(async response=>{if(!response.ok)throw Error();const blob=await response.blob();if(!['image/webp','image/jpeg','image/png'].includes(blob.type)||blob.size<=0||blob.size>8*1024**2)throw Error();if(!live)return;const file=new File([blob],'meal.'+(blob.type==='image/jpeg'?'jpg':blob.type==='image/png'?'png':'webp'),{type:blob.type});objectUrl=URL.createObjectURL(file);setPhoto(file);setPreview(objectUrl);}).catch(()=>{if(live)setPhotoFailed(true);}).finally(()=>{if(live)setPhotoPending(false);});
  return()=>{live=false;abort.abort();if(objectUrl)URL.revokeObjectURL(objectUrl);};
 },[open,url,details?.has_photo,privateMode,secret,postId]);
 const copy=async()=>{if(!url||busy)return;setNotice(null);try{await navigator.clipboard.writeText(url);setNotice('copied');}catch{setNotice('failed');}};
 const more=async()=>{if(!url||busy||photoPending)return;setNotice(null);try{const result=await nativeMealShare(url,t('sharedMeal'),photo);if(result==='copied')setNotice('copied');}catch{setNotice('failed');}};
 let fileSharing=false;try{fileSharing=Boolean(photo&&typeof navigator!=='undefined'&&navigator.canShare?.({files:[photo]}));}catch{/* Unsupported file sharing is stated as link-only. */}
 const labels:Record<ShareTarget,string>={messages:t('shareMessages'),whatsapp:'WhatsApp',copy:t('copyLink'),x:'X',facebook:'Facebook',line:'LINE'};
 const ios=typeof navigator!=='undefined'&&/iPad|iPhone|iPod/.test(navigator.userAgent);
 return <><button type="button" className="min-h-tap px-2 text-detail underline" onClick={()=>void inspect()}>{t('shareMeal')}</button><Sheet open={open} onClose={close} label={t('shareMeal')}>
 <h2 className="text-sheet-head">{t('shareMeal')}</h2>
 {details&&<>
  <div className="mb-3 overflow-hidden rounded-card bg-card">{preview?<img src={preview} alt="" width={640} height={480} className="max-h-[240px] w-full object-contain"/>:photoPending?<p role="status" className="p-3 text-detail">{t('preparingSharePhoto')}</p>:null}<p className="p-3 text-body">{privateMode&&!showName?t('sharedMeal'):details.caption||t('sharedMeal')}</p></div>
  {details.visibility==='everyone'&&<div className="flex flex-wrap gap-2"><button type="button" disabled={busy} aria-pressed={!privateMode} className="min-h-tap underline" onClick={()=>{setPrivateMode(false);setConfirmReplace(false);}}>{t('publicMealLink')}</button>{details.owner&&<button type="button" disabled={busy} aria-pressed={privateMode} className="min-h-tap underline" onClick={()=>setPrivateMode(true)}>{t('shareByLink')}</button>}</div>}
  {privateMode&&details.owner?<>
   <p className="text-detail">{t('linkAudienceNotice')}</p><p className="mt-2 text-detail">{t('linkRetainedCopyNotice')}</p><p className="mt-2 text-detail">{t('linkRecopyNotice')}</p>
   <label className="flex min-h-tap items-center gap-3"><input type="checkbox" checked={showName} disabled={busy} onChange={event=>{const value=event.target.checked;if(secret)void modify('name',value);else setShowName(value);}}/>{t('showMyName')}</label><p className="text-meta text-muted">{t('nameHidingNotice')}</p>
   {!secret?<button type="button" disabled={busy} className="min-h-tap underline" onClick={()=>void modify('replace')}>{t('createShareLink')}</button>:<div className="flex flex-wrap gap-4"><span className="self-center text-detail">{t('sharedByLink')}</span><button type="button" disabled={busy} className="min-h-tap underline" onClick={()=>void modify('off')}>{t('turnLinkOff')}</button><button type="button" disabled={busy} className="min-h-tap underline" onClick={()=>setConfirmReplace(true)}>{t('replaceShareLink')}</button></div>}
   {confirmReplace&&<div className="rounded-card border border-line p-3"><p className="text-detail">{t('replaceLinkWarning')}</p><button type="button" disabled={busy} className="min-h-tap underline" onClick={()=>void modify('replace')}>{t('confirmReplaceLink')}</button><button type="button" disabled={busy} className="ml-4 min-h-tap underline" onClick={()=>setConfirmReplace(false)}>{t('cancelShare')}</button></div>}
  </>:privateMode?<p className="text-detail">{t('onlyOwnerCanSharePrivate')}</p>:<p className="text-detail">{t('publicMealLinkNotice')}</p>}
  {url&&<><div className="my-3 flex flex-wrap gap-2" aria-label={t('shareMeal')}>{shareTargets(locale,privateMode).map(target=>target==='copy'?<button key={target} type="button" disabled={busy} className="min-h-tap rounded-field border border-line px-4" onClick={()=>void copy()}>{labels[target]}</button>:<a key={target} href={shareTargetUrl(target,url,t('sharedMeal'),privateMode,ios)} target={target==='messages'?undefined:'_blank'} rel="noopener noreferrer" referrerPolicy="no-referrer" aria-disabled={busy} className={'flex min-h-tap items-center rounded-field border border-line px-4 '+(busy?'pointer-events-none opacity-50':'')}>{labels[target]}</a>)}</div>
   <button type="button" disabled={busy||photoPending} className="min-h-tap underline" onClick={()=>void more()}>{t('instagramMore')}</button><p className="text-meta text-muted">{fileSharing?t('moreSharesPhoto'):t('moreLinkOnly')}</p>{photoFailed&&<p role="status" className="text-detail">{t('sharePhotoUnavailable')}</p>}
  </>}
 </>}
 {busy&&<p role="status" className="text-detail text-muted">{t('loading')}</p>}{notice&&<p role={notice==='failed'?'alert':'status'} className="text-detail">{t(notice==='copied'?'linkCopied':notice==='off'?'shareLinkOff':'shareFailed')}</p>}
 </Sheet></>;
}
