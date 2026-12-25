'use client';
import {useState} from 'react';
import {useTranslations} from 'next-intl';
import Link from '@/components/DeferredPrefetchLink';
import {failureMessageKey} from '@/lib/worker/failure-message';

/** Round 112: what only the meal's owner is told. */
export function useRetryMeal(postId:string,onRetried:()=>void){
 const [retrying,setRetrying]=useState(false),[error,setError]=useState<{key:'retryAttemptFailed'|'retryFailed'}|null>(null);
 const retry=async()=>{
  setRetrying(true);setError(null);
  try{const response=await fetch(`/api/posts/${postId}/retry`,{method:'POST'});if(!response.ok){setError({key:'retryAttemptFailed'});return;}onRetried();}
  catch{setError({key:'retryFailed'});}finally{setRetrying(false);}
 };
 return {retrying,error,retry};
}
export function useFailReason(reason:string|null|undefined):string{
 const t=useTranslations('post'),capture=useTranslations('capture'),key=failureMessageKey(reason);
 return key==='capture.error_addfb9998f48'?capture('error_addfb9998f48'):t(key);
}
const action='flex min-h-tap items-center font-semibold text-text underline underline-offset-[3px]';
/** A meal that never got its numbers. On its own page, editing means the correction field below; elsewhere it opens that page. */
export function MealFailed({postId,reason,page=false,onRetried}:{postId:string;reason:string|null|undefined;page?:boolean;onRetried:()=>void}){
 const t=useTranslations('post'),{retrying,error,retry}=useRetryMeal(postId,onRetried),why=useFailReason(reason);
 return <div data-meal-failed className="flex flex-col rounded-field bg-accent/10 px-[14px] pb-1 pt-3 text-detail">
  <p className="text-accent-deep">{why}</p>
  <div className="flex flex-wrap gap-x-5"><button type="button" disabled={retrying} onClick={retry} className={action}>{retrying?t('retrying'):t('tryAgain')}</button>
   {page?<button type="button" onClick={()=>document.getElementById('comment-field')?.focus()} className={action}>{t('editMeal')}</button>:<Link href={`/posts/${postId}#comment-field`} className={action}>{t('editMeal')}</Link>}</div>
  {error&&<p role="alert" className="pb-2 text-accent-deep">{t(error.key)}</p>}
 </div>;
}
/** Under a photo of mine that others aren't shown. A photo can only be added once the meal is finished. */
export function RefusedPhoto({postId,ready}:{postId:string;ready:boolean}){
 const t=useTranslations('post');
 return <div data-refused-photo className="flex flex-col text-detail"><p className="text-muted">{t('refusedPhoto')}</p>
  {ready&&<button type="button" onClick={()=>window.dispatchEvent(new CustomEvent('open-entry',{detail:{entry:'camera',forPost:postId,notEaten:false}}))} className={action+' self-start'}>{t('chooseAnotherPhoto')}</button>}</div>;
}
