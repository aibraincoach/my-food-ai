'use client';
import {useState} from 'react';
import {useRouter} from 'next/navigation';
import {useTranslations} from 'next-intl';
import {MEAL_VISIBILITIES,type MealVisibility} from '@/lib/social/visibility';
export default function MealVisibilityControl({postId,visibility}:{postId:string;visibility:MealVisibility}){
 const t=useTranslations('social'),router=useRouter(),[busy,setBusy]=useState(false),[error,setError]=useState(false);
 return <div className="flex flex-col gap-2 border-b border-line px-inset py-3"><label htmlFor={'visibility-'+postId} className="text-meta">{t('mealVisibility')}</label><select id={'visibility-'+postId} value={visibility} disabled={busy} className="min-h-tap rounded-field border border-line bg-field px-3" onChange={async event=>{setBusy(true);setError(false);try{const response=await fetch('/api/posts/'+postId+'/visibility',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({visibility:event.target.value})});if(!response.ok)throw Error();router.refresh();}catch{setError(true);}finally{setBusy(false);}}}>{MEAL_VISIBILITIES.map(level=><option key={level} value={level}>{t(`levels.${level}`)}</option>)}</select>{error&&<p role="alert" className="text-detail text-muted">{t('saveFailed')}</p>}</div>;
}
