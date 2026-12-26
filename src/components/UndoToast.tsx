'use client';
import {useTranslations} from 'next-intl';
import {useEffect,useState} from 'react';
export default function UndoToast({text,onUndo,ms,placement='default',role='status'}:{text:string;onUndo?:()=>void|Promise<void>;ms:number;placement?:'default'|'social'|'follow';role?:'status'|'alert'}){
 const t=useTranslations('feed');
 const [visible,setVisible]=useState(true),[busy,setBusy]=useState(false);
 useEffect(()=>{const timer=setTimeout(()=>setVisible(false),ms);return()=>clearTimeout(timer);},[ms]);
 if(!visible)return null;
 return <div data-toast="" role={role} className={"fixed z-[80] mx-auto flex max-w-phone items-center justify-between bg-text px-4 text-surface "+(placement==='follow'?'inset-x-5 bottom-[calc(96px+env(safe-area-inset-bottom))] min-h-[52px] gap-3 overflow-hidden rounded-[14px] text-[14px]':'text-comment ')+(placement==='follow'?'':placement==='social'?'inset-x-screen-x bottom-[calc(100px+env(safe-area-inset-bottom))] h-12 rounded-[12px]':'inset-x-inset bottom-[100px] h-[52px] rounded-card')}>{placement==='follow'&&onUndo&&<span aria-hidden="true" className="toast-time absolute inset-x-0 bottom-0 h-[3px] origin-left bg-surface opacity-50 motion-reduce:hidden" style={{animationDuration:ms+'ms'}}/>}<span className={"min-w-0 "+(placement==='follow'?'phrases':'wrap-anywhere')}>{text}</span>{onUndo&&<button type="button" disabled={busy} className={"min-h-tap shrink-0 px-2 font-semibold disabled:opacity-50 "+(placement==='follow'?'font-bold! underline underline-offset-2':placement==='social'?'underline underline-offset-2':'')} onClick={()=>{setBusy(true);void Promise.resolve(onUndo()).finally(()=>{setBusy(false);setVisible(false);});}}>{t('undo')}</button>}</div>;
}
