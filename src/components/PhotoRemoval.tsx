'use client';
import {useRef,useState} from 'react';
import {useTranslations} from 'next-intl';
import {useRouter} from 'next/navigation';
import {Sheet} from '@/components/ui/Sheet';

/** Leftovers remove directly from the existing menu; food photos keep confirmation. */
export default function PhotoRemoval({postId,mediaId,notEaten,foodCount,disabled=false,onRemoved,onBusyChange,className}:{postId:string;mediaId:string;notEaten:boolean;foodCount:number;disabled?:boolean;onRemoved?:(id:string)=>void;onBusyChange?:(busy:boolean)=>void;className?:string}){
 const t=useTranslations('post'),tm=useTranslations('postMenu'),router=useRouter();
 const [open,setOpen]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');const lock=useRef(false);
 if(!notEaten&&foodCount<=1)return null;
 const remove=async()=>{if(lock.current)return;lock.current=true;setBusy(true);onBusyChange?.(true);setError('');
  try{
   const response=await fetch(`/api/posts/${postId}/media?media_id=${mediaId}`,{method:'DELETE'});
   if(!response.ok){setError(response.status===409&&!notEaten?t('lastFoodPhoto'):t('removePhotoFailedRetry'));return;}
   setOpen(false);onRemoved?.(mediaId);window.dispatchEvent(new CustomEvent('media-removed',{detail:{id:postId,mediaId}}));router.refresh();
  }catch{setError(t('removePhotoFailedRetry'));}finally{lock.current=false;setBusy(false);onBusyChange?.(false);}
 };
 return <><button type="button" disabled={disabled||busy} className={className} onClick={event=>{event.stopPropagation();setError('');if(notEaten)void remove();else{event.currentTarget.closest('details')?.removeAttribute('open');setOpen(true);}}}>{t('removeThisPhoto')}</button>
  {notEaten&&error&&<p role="alert" className="text-meta text-muted">{error}</p>}
  <Sheet confirmation open={open} onClose={()=>{if(!lock.current)setOpen(false);}} label={t('removeThisPhoto')}>
   <h2 className="text-sheet-head">{t('removeThisPhoto')}</h2><p className="text-detail text-muted">{t('confirmPhotoRemoval')}</p>
   {error&&<p role="alert" className="text-meta text-muted">{error}</p>}
   <button type="button" disabled={busy} onClick={()=>void remove()} className="h-tap rounded-field bg-text text-surface disabled:opacity-50">{t('confirmPhotoRemovalAction')}</button>
   <button type="button" disabled={busy} onClick={()=>setOpen(false)} className="h-tap">{tm('cancel')}</button>
  </Sheet></>;
}
