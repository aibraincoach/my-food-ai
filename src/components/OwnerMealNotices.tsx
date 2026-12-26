'use client';
import {useState} from 'react';
import {useLocale,useTranslations} from 'next-intl';
import type {Locale} from '@/i18n/locales';
import {formatNumber} from '@/i18n/format';
import Link from '@/components/DeferredPrefetchLink';
import {Icon} from '@/components/ui/Icon';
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
/** Why new numbers for a meal that had some didn't come: the meal page's words. */
export function useUpdateFailReason(reason:string|null|undefined):string{
 const t=useTranslations('thread'),why=useFailReason(reason),said=failureMessageKey(reason)==='capture.error_addfb9998f48'||reason==='leftovers_photo_mismatch'||reason==='leftovers_quantity_unrepresentable';
 return said?why:t(reason==='drink_correction_not_exact'?'drinkCorrectionNotExact':'updateFailed');
}
const small='flex h-11 items-center justify-center rounded-[22px] px-[18px] text-[14px] font-semibold disabled:opacity-50 ';
export const noticePrimary=small+'bg-text text-surface',noticeSecondary=small+'border border-line bg-white text-text';
const failedButton='flex h-11 items-center justify-center rounded-thumb px-[18px] whitespace-nowrap max-[359px]:flex-auto max-[359px]:px-2 text-[14px] font-semibold disabled:opacity-50 ',failedPlain=failedButton+'border border-line bg-white text-text';
const box='phrases flex flex-col gap-2.5 rounded-[12px] bg-[oklch(0.97_0.025_25)] px-3.5 py-3 text-[13px] leading-[1.5] text-accent-deep';
/** A meal that never got its numbers. On its own page, editing means the correction field below; elsewhere it opens that page. */
export function MealFailed({postId,reason,photo,page=false,onRetried,onDelete}:{postId:string;reason:string|null|undefined;photo:boolean;page?:boolean;onRetried:()=>void;onDelete:()=>void}){
 const t=useTranslations('post'),{retrying,error,retry}=useRetryMeal(postId,onRetried),said=useFailReason(reason),key=failureMessageKey(reason);
 const why=key==='failureMeal'||key==='failureAnalysisRefused'?t(photo?'nutritionFailedPhoto':'nutritionFailedMeal'):said;
 return <div data-meal-failed className="phrases flex flex-col gap-2.5 text-[13px] leading-[1.5]">
  <p className="flex gap-2 rounded-[12px] bg-[oklch(0.97_0.025_25)] px-3.5 py-3 text-text"><Icon name="alert" size={18} className="mt-px shrink-0 text-accent-deep"/><span className="min-w-0 text-pretty">{why}</span></p>
  <div className="flex flex-wrap gap-2 max-[359px]:flex-nowrap"><button type="button" disabled={retrying} onClick={retry} className={failedButton+'bg-text text-surface'}>{retrying?t('retrying'):t('tryAgain')}</button>
   {page?<button type="button" onClick={()=>document.getElementById('comment-field')?.focus()} className={failedPlain}>{t('editMeal')}</button>:<Link href={`/posts/${postId}#comment-field`} className={failedPlain}>{t('editMeal')}</Link>}
   <button type="button" onClick={onDelete} className={failedPlain}>{t('delete')}</button></div>
  {error&&<p role="alert">{t(error.key)}</p>}
 </div>;
}
/** Under a photo of mine that others aren't shown. A photo can only be added once the meal is finished; the row keeps its height. */
export function RefusedPhoto({postId,ready,number}:{postId:string;ready:boolean;/** Its place in the meal, when the meal has several photos. */number?:number}){
 const t=useTranslations('post'),locale=useLocale() as Locale;
 return <div data-refused-photo className={box}><p>{number?t('refusedPhotoNumber',{number:formatNumber(locale,number,{useGrouping:false})}):t('refusedPhoto')}</p>
  <div className="flex min-h-11 items-center">{ready?<button type="button" onClick={()=>window.dispatchEvent(new CustomEvent('open-entry',{detail:{entry:'camera',forPost:postId,notEaten:false}}))} className={noticeSecondary}>{t('chooseAnotherPhoto')}</button>:<p className="text-muted">{t('chooseLater')}</p>}</div></div>;
}
