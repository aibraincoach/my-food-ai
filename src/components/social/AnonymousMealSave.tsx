'use client';
import {useState} from 'react';
import {useTranslations} from 'next-intl';
import {Sheet} from '@/components/ui/Sheet';
import AnonymousMealJoinForm from './AnonymousMealJoinForm';
/** Dismissing the account request never changes the guest or their saved meal. */
export default function AnonymousMealSave(){
 const t=useTranslations('auth'),[open,setOpen]=useState(false),[later,setLater]=useState(false);
 if(later)return null;
 return <section className="mx-inset my-4 flex flex-col gap-3 rounded-field border border-line p-4">
  <h2 className="text-section font-semibold">{t('anonymousSaveMeal')}</h2>
  <button type="button" className="min-h-field-h rounded-field bg-text px-4 font-semibold text-surface" onClick={()=>setOpen(true)}>{t('anonymousSaveMeal')}</button>
  <button type="button" className="min-h-tap text-detail" onClick={()=>setLater(true)}>{t('anonymousLater')}</button>
  <Sheet modal open={open} onClose={()=>setOpen(false)} label={t('anonymousCreateAccount')}>
   <div className="flex flex-col gap-4"><h2 className="text-section font-semibold">{t('anonymousCreateAccount')}</h2><AnonymousMealJoinForm/></div>
  </Sheet>
 </section>;
}
