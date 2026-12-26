'use client';
import {useEffect,useState} from 'react';
import {useTranslations} from 'next-intl';
import UndoToast from '@/components/UndoToast';
import {takePasswordSaved} from '@/lib/auth/password-saved';
import {takeTypedEmail} from '@/lib/auth/typed-email';
/** On Home the signing in is over: the email typed on the way is forgotten, and a changed password is confirmed. */
export default function PasswordSavedToast(){
 const t=useTranslations('feed'),[shown,setShown]=useState(false);
 useEffect(()=>{const timer=setTimeout(()=>{takeTypedEmail();if(takePasswordSaved())setShown(true);},0);return()=>clearTimeout(timer);},[]);
 return shown?<UndoToast text={t('passwordChanged')} ms={4000}/>:null;
}
