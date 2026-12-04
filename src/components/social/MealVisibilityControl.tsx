'use client';
import {useState,useSyncExternalStore} from 'react';
import {useRouter} from 'next/navigation';
import {useTranslations} from 'next-intl';
import {MEAL_VISIBILITIES,type MealVisibility} from '@/lib/social/visibility';
// Keep server-rendered inputs inert until their client handlers are attached.
const subscribeReady=()=>()=>{};
const clientReady=()=>true,serverReady=()=>false;
export default function MealVisibilityControl({postId,visibility}:{postId:string;visibility:MealVisibility}){
 const ready=useSyncExternalStore(subscribeReady,clientReady,serverReady);
 const t=useTranslations('social'),router=useRouter(),[current,setCurrent]=useState(visibility),[busy,setBusy]=useState(false),[error,setError]=useState(false);
 return <div className="flex flex-col gap-2 border-b border-line px-inset py-3"><label htmlFor={'visibility-'+postId} className="text-meta">{t('mealVisibility')}</label><select id={'visibility-'+postId} value={current} disabled={busy||!ready} className="min-h-tap rounded-field border border-line bg-field px-3" onChange={async event=>{const previous=current,value=event.target.value as MealVisibility;setCurrent(value);setBusy(true);setError(false);try{const response=await fetch('/api/posts/'+postId+'/visibility',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({visibility:value})});if(!response.ok)throw Error();router.refresh();}catch{setCurrent(previous);setError(true);}finally{setBusy(false);}}}>{MEAL_VISIBILITIES.map(level=><option key={level} value={level}>{t(`levels.${level}`)}</option>)}</select>{error&&<p role="alert" className="text-detail text-muted">{t('saveFailed')}</p>}</div>;
}
