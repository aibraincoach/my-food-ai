'use client';
import {useTranslations} from 'next-intl';
import {useId,useLayoutEffect,useRef,useState,type ReactNode,type InputHTMLAttributes} from 'react';

type Props=InputHTMLAttributes<HTMLInputElement>&{label:string;labelAction?:ReactNode;help?:string;error?:string};
export function AuthField({label,labelAction,help,error,id,type='text',className='',...props}:Props){
 const t=useTranslations('auth');
 const generated=useId(),inputId=id??generated;
 const [shown,setShown]=useState(false);
 const password=type==='password',field=useRef<HTMLInputElement>(null);
 useLayoutEffect(()=>{
  if(!password)return;
  // Capture the node before Activity detaches refs while retaining its DOM.
  const input=field.current,form=input?.form;
  const clear=()=>{
   if(input){input.value='';input.defaultValue='';input.removeAttribute('value');}
   for(const response of form?.querySelectorAll<HTMLInputElement|HTMLTextAreaElement>('[name="h-captcha-response"],[name="g-recaptcha-response"]')??[]){response.value='';response.defaultValue='';response.removeAttribute('value');}
   setShown(false);
  };
  window.addEventListener('pagehide',clear);
  return()=>{window.removeEventListener('pagehide',clear);clear();};
 },[password]);
 const describedBy=[props['aria-describedby'],help?`${inputId}-help`:null,error?`${inputId}-error`:null].filter(Boolean).join(' ')||undefined;
 return <div className={`flex flex-col gap-[6px] ${className}`}>
  <div className="flex items-center justify-between gap-2"><label htmlFor={inputId} className="text-[13px] text-muted">{label}</label>{labelAction}</div>
  <div className={`flex h-field-h items-center gap-grid rounded-field border bg-white px-field-x text-text ${error?'border-[#B02A2D] ring-1 ring-inset ring-[#B02A2D]':'border-line focus-within:border-text focus-within:ring-1 focus-within:ring-inset focus-within:ring-text'}`}>
   <input {...props} ref={field} id={inputId} type={password&&shown?'text':type} aria-describedby={describedBy} aria-invalid={error?true:props['aria-invalid']} className="h-full min-w-0 w-full bg-transparent text-body outline-none placeholder:text-muted disabled:opacity-50"/>
   {password?<button type="button" aria-label={shown?t('hidePassword'):t('showPassword')} aria-pressed={shown} onClick={()=>setShown(value=>!value)} className="min-h-tap shrink-0 px-grid text-[13px] font-semibold">{shown?t('hide'):t('show')}</button>:null}
  </div>
  {help?<p id={`${inputId}-help`} className="text-[12px] leading-[16px] text-muted">{help}</p>:null}
  {error?<p id={`${inputId}-error`} role="alert" className="text-[13px] leading-[16px] text-[#B02A2D]">{error}</p>:null}
 </div>;
}
