'use client';
import {useEffect,useRef,type ComponentProps} from 'react';
import {forgetPasswordSaved} from '@/lib/auth/password-saved';
import {AuthField} from './AuthField';
import {keepTypedEmail,takeTypedEmail} from '@/lib/auth/typed-email';
/** Starts with the email typed on the page before, and keeps what was typed when the server sends the form back. */
export function ResetEmailField({focused=false,...props}:ComponentProps<typeof AuthField>&{focused?:boolean}){
 const box=useRef<HTMLDivElement>(null);
 useEffect(()=>{
  forgetPasswordSaved();
  const field=box.current?.querySelector('input'),form=field?.form,email=takeTypedEmail();
  if(!field)return;
  // The default too: React empties a form it has sent back to its defaults.
  if(email&&!field.value){field.defaultValue=email;field.value=email;}
  if(focused)field.focus();
  const keep=()=>{const typed=field.value.trim();field.defaultValue=typed;if(!/\s/.test(typed))keepTypedEmail(typed);};
  form?.addEventListener('submit',keep);return()=>form?.removeEventListener('submit',keep);
 },[focused]);
 return <div ref={box}><AuthField {...props}/></div>;
}
