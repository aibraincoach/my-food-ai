'use client';
import{CORRECTION_VOLUME_ML}from'@/lib/intake/correction-volume';
import {useRef,useState}from'react';
import {useTranslations}from'next-intl';
import {Sheet}from'./ui/Sheet';import{Field}from'./ui/Field';import{Button}from'./ui/Button';
import type{DetailItem}from'@/lib/posts/items';
import{drinksFromItems}from'@/lib/intake/drinks-from-items';
import{drinkCorrectionSentence}from'@/lib/intake/meal-drink-correction';
import{useApiFailureText}from'@/i18n/api-error-text';
export default function MealDrinkEditSheet({postId,item,index,open,onClose,onSaved}:{postId:string;item:DetailItem;index:number;open:boolean;onClose:()=>void;onSaved:()=>void}){
 const t=useTranslations('postMenu'),apiError=useApiFailureText(),drink=drinksFromItems([item])[0];
 const[name,setName]=useState(item.name),[ml,setMl]=useState(drink?.ml==null?'':String(drink.ml)),[caffeine,setCaffeine]=useState(drink?.caffeineUnknown?'':drink?String(drink.caffeineMg):''),[error,setError]=useState(''),[busy,setBusy]=useState(false),saving=useRef(false);
 async function save(){if(saving.current)return;let text;try{if(caffeine==='')throw Error();text=drinkCorrectionSentence({index,previousName:item.name,name,ml:Number(ml),caffeineMg:Number(caffeine)});}catch{setError(t('drinkCorrectionRequired'));return;}
 saving.current=true;setBusy(true);setError('');try{const response=await fetch(`/api/posts/${postId}/comments`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text})});const result=await response.json();if(!response.ok){setError(apiError(result,'route_770fa8b158ed'));return;}onSaved();}catch{setError(t('itemSaveFailed'));}finally{saving.current=false;setBusy(false);}}
 return <Sheet modal open={open} onClose={()=>{if(!busy)onClose();}} label={t('editMealItem')}>
  <h2 className="text-sheet-title">{t('editMealItem')}</h2>
  <Field label={t('nameField')} value={name} maxLength={160} disabled={busy} onChange={e=>setName(e.target.value)}/>
  <Field label={t('portionField')} suffix={<span className="whitespace-nowrap">ml</span>} type="number" min={CORRECTION_VOLUME_ML.min} max={CORRECTION_VOLUME_ML.max} step="any" value={ml} disabled={busy} onChange={e=>setMl(e.target.value)}/>
  <Field label={t('caffeineCorrectionField')} suffix="mg" type="number" min="0" max="1000" step="any" value={caffeine} disabled={busy} onChange={e=>setCaffeine(e.target.value)}/>
  {error&&<p role="alert" className="text-meta text-muted">{error}</p>}
  <Button disabled={busy} onClick={()=>void save()}>{busy?t('saving'):t('save')}</Button>
 </Sheet>;
}
