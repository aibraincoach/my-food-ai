'use client';
import {useState} from 'react';
import {useRouter} from 'next/navigation';
import {useTranslations} from 'next-intl';
import {Sheet} from '@/components/ui/Sheet';
import {Field} from '@/components/ui/Field';
import {Button} from '@/components/ui/Button';
import {DISPLAY_NAME_MAX_LENGTH,parseDisplayName} from '@/lib/social/display-name';
export default function ProfileNameControl({initialName}:{initialName:string|null}){
 const t=useTranslations('profile'),router=useRouter(),[open,setOpen]=useState(false),[draft,setDraft]=useState(initialName??''),[busy,setBusy]=useState(false),[error,setError]=useState(false);
 const valid=parseDisplayName(draft).ok;
 return <><button type="button" className="min-h-tap text-detail underline" onClick={()=>{setDraft(initialName??'');setError(false);setOpen(true);}}>{t('editDisplayName')}</button>
 <Sheet open={open} onClose={()=>{if(!busy)setOpen(false);}} label={t('editDisplayName')} modal>
  <h2 className="text-sheet-head">{t('editDisplayName')}</h2>
  <form className="flex flex-col gap-3" onSubmit={async event=>{event.preventDefault();if(busy||!valid)return;setBusy(true);setError(false);try{
   const response=await fetch('/api/profile/display-name',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({display_name:draft})});
   const data=await response.json();const wanted=parseDisplayName(draft);
   if(!response.ok||!wanted.ok||data.display_name!==wanted.value)throw Error('Save failed');
   setOpen(false);router.refresh();
  }catch{setError(true);}finally{setBusy(false);}}}>
   <Field label={t('displayName')} name="display_name" autoComplete="name" maxLength={DISPLAY_NAME_MAX_LENGTH*2} value={draft} disabled={busy} onChange={event=>{setDraft(event.target.value);setError(false);}}/>
   <p className="text-detail text-muted">{t('displayNameNotice',{limit:DISPLAY_NAME_MAX_LENGTH})}</p>
   {!valid&&<p role="alert" className="text-detail text-muted">{t('displayNameInvalid',{limit:DISPLAY_NAME_MAX_LENGTH})}</p>}
   {error&&<p role="alert" className="text-detail text-muted">{t('displayNameSaveFailed')}</p>}
   <Button type="submit" disabled={busy||!valid}>{t('saveDisplayName')}</Button>
  </form>
 </Sheet></>;
}
