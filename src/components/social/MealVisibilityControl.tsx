'use client';
import {useEffect,useRef,useState,useSyncExternalStore} from 'react';
import {Icon} from '@/components/ui/Icon';
import {useRouter} from 'next/navigation';
import {useTranslations} from 'next-intl';
import {abortSignals} from '@/lib/cancellation';
import {readMealAudience,saveMealAudience,needsPublicConfirmation} from '@/lib/sharing/audience';
import {type MealVisibility} from '@/lib/social/visibility';
import AudienceSheet,{AudienceIcon} from './AudienceSheet';
const subscribeReady=()=>()=>{};
/** Audience-only owner editor. Sharing unfinished meals remains unavailable. */
export default function MealVisibilityControl({postId,visibility,shareRestricted=false,menu}:{postId:string;visibility:MealVisibility;shareRestricted?:boolean;menu?:{onOpening:()=>void;className:string}}){
 const ready=useSyncExternalStore(subscribeReady,()=>true,()=>false),t=useTranslations('social'),share=useTranslations('post.share'),router=useRouter();
 const [current,setCurrent]=useState(visibility),[busy,setBusy]=useState(false),[error,setError]=useState<{phase:'read'|'save'}|null>(null),[open,setOpen]=useState(false),[confirmPublic,setConfirmPublic]=useState(false),[saved,setSaved]=useState(false),[inspected,setInspected]=useState(false);
 const running=useRef(false),inspecting=useRef(false),known=useRef(false),generation=useRef(0);
 const [serverVisibility,setServerVisibility]=useState(visibility);
 if(serverVisibility!==visibility){setServerVisibility(visibility);setCurrent(visibility);}
 useEffect(()=>{const counter=generation;return()=>{counter.current++;};},[]);
 const close=()=>{if(running.current&&!inspecting.current)return;generation.current++;known.current=false;setInspected(false);running.current=false;inspecting.current=false;setBusy(false);setOpen(false);setError(null);setConfirmPublic(false);};
 const inspect=async()=>{
  if(running.current)return;const version=++generation.current;running.current=true;inspecting.current=true;known.current=false;setInspected(false);setBusy(true);setOpen(true);setError(null);setSaved(false);setConfirmPublic(false);
  try{const value=await readMealAudience(postId,fetch,abortSignals.timeout(8000));if(version!==generation.current)return;setCurrent(value);known.current=true;setInspected(true);}
  catch{if(version===generation.current)setError({phase:'read'});}
  finally{if(version===generation.current){running.current=false;inspecting.current=false;setBusy(false);}}
 };
 const save=async(value:MealVisibility)=>{
  if(running.current||!known.current||value===current)return;const version=generation.current;running.current=true;setBusy(true);setError(null);setSaved(false);
  try{const actual=await saveMealAudience(postId,value,fetch,abortSignals.timeout(8000));if(version!==generation.current)return;setCurrent(actual);known.current=false;setInspected(false);setSaved(true);setConfirmPublic(false);setOpen(false);router.refresh();}
  catch{if(version===generation.current){known.current=false;setInspected(false);setError({phase:'save'});setConfirmPublic(false);}}
  finally{if(version===generation.current){running.current=false;setBusy(false);}}
 };
 const choose=(value:MealVisibility)=>{if(running.current||!known.current||value===current)return;setSaved(false);if(needsPublicConfirmation(current,value)){setConfirmPublic(true);return;}setConfirmPublic(false);void save(value);};
 return <>{shareRestricted&&<p className="px-screen-x pt-3 text-detail text-muted">{share('shareRestricted')}</p>}{menu?<button type="button" disabled={busy||!ready} className={menu.className} onClick={()=>{menu.onOpening();void inspect();}}>{share('audienceLabel')}</button>:<button type="button" disabled={busy||!ready} className="mx-screen-x flex min-h-[77px] w-[calc(100%-40px)] items-center gap-[14px] border-b border-hairline text-left" onClick={()=>void inspect()}><AudienceIcon level={current} size={22}/><span className="flex flex-1 flex-col gap-0.5"><span className="text-[14px] font-semibold">{shareRestricted?share('audienceLabel'):t('mealVisibility')}</span><span className="text-[13px] text-muted">{t(`levels.${current}`)}</span></span><Icon name="chevron-right" size={18} className="text-muted"/></button>}{saved&&<p role="status" className="mx-screen-x text-detail">{share('audienceSaved')}</p>}<AudienceSheet open={open} title={t('mealVisibility')} value={current} onSelect={choose} onClose={close} busy={busy} disabled={!inspected}>
  {error&&<p role="alert" className="py-2 text-detail text-muted">{share(error.phase==='read'?'audienceReadFailed':'audienceEditorSaveUnconfirmed')}</p>}
  {confirmPublic&&<div role="group" aria-label={share('makePublicTitle')}><p className="text-detail">{share('makePublicTitle')}</p><button type="button" disabled={busy||!inspected} className="min-h-tap underline" onClick={()=>void save('everyone')}>{share('makePublic')}</button><button type="button" disabled={busy||!inspected} className="ml-4 min-h-tap underline" onClick={()=>{if(!running.current&&known.current)setConfirmPublic(false);}}>{share('cancelShare')}</button></div>}
 </AudienceSheet></>;
}
