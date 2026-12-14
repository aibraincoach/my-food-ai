'use client';
import {useTranslations} from 'next-intl';
import {useEffect,useState} from 'react';
export default function UndoToast({text,onUndo,ms,placement='default',tone}:{text:string;onUndo?:()=>void|Promise<void>;ms:number;placement?:'default'|'social';tone?:'error'}){
 const t=useTranslations('feed');
 const [visible,setVisible]=useState(true),[busy,setBusy]=useState(false);
 useEffect(()=>{const timer=setTimeout(()=>setVisible(false),ms);return()=>clearTimeout(timer);},[ms]);
 if(!visible)return null;
 return <div role={tone==='error'?'alert':'status'} className={"fixed z-[80] mx-auto flex max-w-phone items-center justify-between bg-text px-4 text-comment text-surface "+(placement==='social'?'inset-x-screen-x bottom-[calc(100px+env(safe-area-inset-bottom))] h-12 rounded-[12px]':'inset-x-inset bottom-[100px] h-[52px] rounded-card')}><span className="flex items-center gap-[10px]">{tone==='error'&&<span aria-hidden="true" className="size-2 flex-none rounded-full bg-accent"/>}{text}</span>{onUndo&&<button type="button" disabled={busy} className={"min-h-tap px-2 font-semibold disabled:opacity-50 "+(placement==='social'?'underline underline-offset-2':'')} onClick={()=>{setBusy(true);void Promise.resolve(onUndo()).finally(()=>{setBusy(false);setVisible(false);});}}>{t('undo')}</button>}</div>;
}
