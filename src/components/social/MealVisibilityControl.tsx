'use client';
import {useState,useSyncExternalStore} from 'react';
import {useRouter} from 'next/navigation';
import {useTranslations} from 'next-intl';
import {type MealVisibility} from '@/lib/social/visibility';
import AudienceSheet,{AudienceIcon} from './AudienceSheet';
const subscribeReady=()=>()=>{};
export default function MealVisibilityControl({postId,visibility}:{postId:string;visibility:MealVisibility}){
 const ready=useSyncExternalStore(subscribeReady,()=>true,()=>false),t=useTranslations('social'),router=useRouter(),[current,setCurrent]=useState(visibility),[busy,setBusy]=useState(false),[error,setError]=useState(false),[open,setOpen]=useState(false);
 const save=async(value:MealVisibility)=>{setBusy(true);setError(false);try{const response=await fetch(`/api/posts/${postId}/visibility`,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({visibility:value})});if(!response.ok)throw Error();setCurrent(value);setOpen(false);router.refresh();}catch{setError(true);}finally{setBusy(false);}};
 return <><button type="button" disabled={busy||!ready} className="flex min-h-tap items-center gap-2 px-inset text-[13px]" onClick={()=>setOpen(true)}><AudienceIcon level={current} size={16}/><span>{t('sharedWith')}</span><span>{t(`levels.${current}`)}</span></button><AudienceSheet open={open} title={t('mealVisibility')} value={current} onSelect={value=>void save(value)} onClose={()=>setOpen(false)} busy={busy}>{error&&<p role="alert" className="py-2 text-detail text-muted">{t('saveFailed')}</p>}</AudienceSheet></>;
}
