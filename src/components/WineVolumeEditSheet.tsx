'use client';
import{CORRECTION_VOLUME_ML}from'@/lib/intake/correction-volume';
import{wineCorrectionSentence}from'@/lib/intake/wine-correction';
import{useRef,useState}from'react';
import{useTranslations}from'next-intl';
import{Sheet}from'./ui/Sheet';import{Field}from'./ui/Field';import{Button}from'./ui/Button';
import type{DetailItem}from'@/lib/posts/items';
import{useApiFailureText}from'@/i18n/api-error-text';
// Existing correction workflow and persist_correction; no direct nutrition write.
export default function WineVolumeEditSheet({postId,item,index,open,onClose,onSaved}:{postId:string;item:DetailItem;index:number;open:boolean;onClose:()=>void;onSaved:()=>void}){
 const t=useTranslations('postMenu'),apiError=useApiFailureText();
 const[ml,setMl]=useState(item.portion_text?.match(/^(\d+(?:\.\d+)?) ml$/)?.[1]??''),[error,setError]=useState(''),[busy,setBusy]=useState(false),saving=useRef(false);
 async function save(){if(saving.current)return;const amount=Number(ml);if(!Number.isFinite(amount)||amount<CORRECTION_VOLUME_ML.min||amount>CORRECTION_VOLUME_ML.max){setError(t('foodPortionRequired'));return;}
 saving.current=true;setBusy(true);setError('');try{const response=await fetch(`/api/posts/${postId}/comments`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text:wineCorrectionSentence({index,previousName:item.name,ml:amount})})});const result=await response.json();if(!response.ok){setError(apiError(result,'route_770fa8b158ed'));return;}onSaved();}catch{setError(t('itemSaveFailed'));}finally{saving.current=false;setBusy(false);}}
 return <Sheet modal open={open} onClose={()=>{if(!busy)onClose();}} label={t('editMealItem')}>
  <h2 className="text-sheet-title">{item.name}</h2>
  <Field label={t('portionField')} suffix={<span className="whitespace-nowrap">ml</span>} type="number" min={CORRECTION_VOLUME_ML.min} max={CORRECTION_VOLUME_ML.max} step="any" value={ml} disabled={busy} onChange={e=>setMl(e.target.value)}/>
  {error&&<p role="alert" className="text-meta text-muted">{error}</p>}
  <Button disabled={busy} onClick={()=>void save()}>{busy?t('saving'):t('save')}</Button>
 </Sheet>;
}
