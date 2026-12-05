'use client';
import {useState,useSyncExternalStore} from 'react';
import {Icon} from '@/components/ui/Icon';
import {useRouter} from 'next/navigation';
import {useTranslations} from 'next-intl';
import {type MealVisibility} from '@/lib/social/visibility';
import AudienceSheet,{AudienceIcon} from './AudienceSheet';
const subscribeReady=()=>()=>{};
export default function MealVisibilityControl({postId,visibility}:{postId:string;visibility:MealVisibility}){
 const ready=useSyncExternalStore(subscribeReady,()=>true,()=>false),t=useTranslations('social'),router=useRouter(),[current,setCurrent]=useState(visibility),[busy,setBusy]=useState(false),[error,setError]=useState(false),[open,setOpen]=useState(false);
 const [serverVisibility,setServerVisibility]=useState(visibility);
 if(serverVisibility!==visibility){setServerVisibility(visibility);setCurrent(visibility);}
 const save=async(value:MealVisibility)=>{setBusy(true);setError(false);try{const response=await fetch(`/api/posts/${postId}/visibility`,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({visibility:value})});if(!response.ok)throw Error();setCurrent(value);setOpen(false);router.refresh();}catch{setError(true);}finally{setBusy(false);}};
 return <><button type="button" disabled={busy||!ready} className="mx-screen-x flex min-h-[77px] w-[calc(100%-40px)] items-center gap-[14px] border-b border-hairline text-left" onClick={()=>{setError(false);setOpen(true);}}><AudienceIcon level={current} size={22}/><span className="flex flex-1 flex-col gap-0.5"><span className="text-[14px] font-semibold">{t('mealVisibility')}</span><span className="text-[13px] text-muted">{t(`levels.${current}`)}</span></span><Icon name="chevron-right" size={18} className="text-muted"/></button><AudienceSheet open={open} title={t('mealVisibility')} value={current} onSelect={value=>void save(value)} onClose={()=>{setError(false);setOpen(false);}} busy={busy}>{error&&<p role="alert" className="py-2 text-detail text-muted">{t('saveFailed')}</p>}</AudienceSheet></>;
}
