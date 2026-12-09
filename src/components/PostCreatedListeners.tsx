"use client";
import PushPrompt from "@/components/PushPrompt";
import UndoToast from '@/components/UndoToast';
import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import {createPortal,flushSync} from 'react-dom';
import {useTranslations} from 'next-intl';
import {activeModalPanel} from '@/lib/ui/modal';
type Notice={key:number;target:HTMLElement};
type Waiter={shown:()=>void;failed:()=>void;release:()=>void};
export default function PostCreatedListeners(){
 const t=useTranslations('feed'),[notice,setNotice]=useState<Notice|null>(null),root=useRef<HTMLDivElement>(null);
 const waiters=useRef(new Set<Waiter>()),sequence=useRef(0);
 const noticeKey=notice?.key;
 useEffect(()=>{
  const pending=waiters.current;
  const show=(event:Event)=>{
   const{shown,failed,signal}=(event as CustomEvent).detail??{};
   if(typeof shown!=='function'||typeof failed!=='function'||signal?.aborted)return;
   const waiter:Waiter={shown,failed,release:()=>signal?.removeEventListener('abort',cancel)};
   const cancel=()=>{pending.delete(waiter);waiter.release();failed();};
   signal?.addEventListener('abort',cancel,{once:true});pending.add(waiter);
   flushSync(()=>setNotice({key:++sequence.current,target:activeModalPanel()??document.body}));
  };
  window.addEventListener('public-audience-notice',show);
  return()=>{window.removeEventListener('public-audience-notice',show);for(const waiter of pending){waiter.release();waiter.failed();}pending.clear();};
 },[]);
 useEffect(()=>{if(!noticeKey)return;const timer=setTimeout(()=>{for(const waiter of waiters.current){waiter.release();waiter.failed();}waiters.current.clear();setNotice(null);},10000);return()=>clearTimeout(timer);},[noticeKey]);
 useEffect(()=>{if(!notice)return;const observer=new MutationObserver(()=>{const target=activeModalPanel()??document.body;if(target!==notice.target)setNotice(current=>current?{...current,target}:null);});observer.observe(document.body,{childList:true,subtree:true});return()=>observer.disconnect();},[notice]);
 useLayoutEffect(()=>{
  if(!notice)return;const frame=requestAnimationFrame(()=>{
   const status=root.current?.querySelector<HTMLElement>('[role="status"]'),modal=activeModalPanel();
   const rect=status?.getBoundingClientRect(),hit=rect?document.elementFromPoint(rect.left+rect.width/2,rect.top+rect.height/2):null;
   const viewTop=window.visualViewport?.offsetTop??0,viewBottom=viewTop+(window.visualViewport?.height??innerHeight);
   const visible=!!status&&!!rect&&!status.closest('[inert],[hidden],[aria-hidden="true"]')&&!!status.getClientRects().length&&(!modal||modal.contains(status))&&getComputedStyle(status).visibility!=='hidden'&&!!hit&&status.contains(hit)&&rect.top>=viewTop&&rect.bottom<=viewBottom;
   const pending=[...waiters.current];waiters.current.clear();
   for(const waiter of pending){waiter.release();if(visible)waiter.shown();else waiter.failed();}
  });return()=>cancelAnimationFrame(frame);
 },[notice]);
 return <><PushPrompt/>{notice&&createPortal(<div ref={root} data-public-audience-notice><UndoToast key={notice.key} text={t('publicAudienceNotice')} ms={10000}/></div>,notice.target)}</>;
}
