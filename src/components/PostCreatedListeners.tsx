"use client";
import PushPrompt from "@/components/PushPrompt";
import UndoToast from '@/components/UndoToast';
import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import {createPortal,flushSync} from 'react-dom';
import {useTranslations} from 'next-intl';
import {activeModalPanel} from '@/lib/ui/modal';
type Notice={key:number;target:HTMLElement;shown:()=>void;failed:()=>void};
export default function PostCreatedListeners(){
 const t=useTranslations('feed'),[notice,setNotice]=useState<Notice|null>(null),root=useRef<HTMLDivElement>(null);
 const noticeKey=notice?.key;
 useEffect(()=>{
  const show=(event:Event)=>{const{shown,failed}=(event as CustomEvent).detail??{};if(typeof shown!=='function'||typeof failed!=='function')return;flushSync(()=>setNotice({key:Date.now(),target:activeModalPanel()??document.body,shown,failed}));};
  window.addEventListener('public-audience-notice',show);return()=>window.removeEventListener('public-audience-notice',show);
 },[]);
 useEffect(()=>{if(!noticeKey)return;const timer=setTimeout(()=>setNotice(null),10000);return()=>clearTimeout(timer);},[noticeKey]);
 useEffect(()=>{if(!notice)return;const observer=new MutationObserver(()=>{if(!notice.target.isConnected)setNotice(current=>current?{...current,target:activeModalPanel()??document.body}:null);});observer.observe(document.body,{childList:true,subtree:true});return()=>observer.disconnect();},[notice]);
 useLayoutEffect(()=>{
  if(!notice)return;const frame=requestAnimationFrame(()=>{
   const status=root.current?.querySelector<HTMLElement>('[role="status"]'),modal=activeModalPanel();
   if(!status||status.closest('[inert],[hidden],[aria-hidden="true"]')||!status.getClientRects().length||(modal&&!modal.contains(status))){notice.failed();return;}
   const rect=status.getBoundingClientRect(),hit=document.elementFromPoint(rect.left+rect.width/2,rect.top+rect.height/2);
   if(getComputedStyle(status).visibility==='hidden'||!hit||!status.contains(hit)){notice.failed();return;}
   notice.shown();
  });return()=>cancelAnimationFrame(frame);
 },[notice]);
 return <><PushPrompt/>{notice&&createPortal(<div ref={root} data-public-audience-notice><UndoToast key={notice.key} text={t('publicAudienceNotice')} ms={10000}/></div>,notice.target)}</>;
}
