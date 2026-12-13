'use client';
import {useCallback,useEffect,useRef,useState} from 'react';
import {useTranslations} from 'next-intl';
import PublicMealPreview from './PublicMealPreview';
import type {PublicFeedPage} from '@/lib/social/public-feed';
export default function PublicFeed({initial,readAt}:{initial:PublicFeedPage;readAt:number}){
 const t=useTranslations('social'),f=useTranslations('feed'),front=useTranslations('publicFront');
 const sentinel=useRef<HTMLDivElement|null>(null),intersecting=useRef(false);
 const [cards,setCards]=useState(initial.cards),[next,setNext]=useState(initial.next),[error,setError]=useState(false);
 const request=useRef<AbortController|null>(null);
 useEffect(()=>()=>request.current?.abort(),[]);
 const more=useCallback(async()=>{
  if(request.current||!next)return;const controller=new AbortController();request.current=controller;setError(false);
  try{
   for(let attempt=0;attempt<2;attempt++){
    try{
     const response=await fetch('/api/public-feed?before='+encodeURIComponent(next),{cache:'no-store',signal:controller.signal});
     if(!response.ok)throw Error('Public page unavailable');
     const result=await response.json() as PublicFeedPage;
     if(!Array.isArray(result.cards)||result.cards.some(card=>card.visibility!=='everyone')||(result.next!==null&&typeof result.next!=='string'))throw Error('Invalid public page');
     if(!controller.signal.aborted){setCards(old=>[...old,...result.cards.filter(card=>!old.some(existing=>existing.id===card.id))]);setNext(result.next);}
     return;
    }catch{
     if(controller.signal.aborted)return;
     if(attempt===1){setError(true);return;}
     // One delayed retry recovers short pages that cannot leave the viewport.
     // Further attempts require a new intersection, focus or online event.
     await new Promise<void>(resolve=>{
      const finish=()=>{clearTimeout(timer);controller.signal.removeEventListener('abort',finish);resolve();};
      const timer=setTimeout(finish,1000);controller.signal.addEventListener('abort',finish,{once:true});
     });
     if(controller.signal.aborted)return;
    }
   }
  }finally{if(request.current===controller)request.current=null;}
 },[next]);
 // Round17c: "edge-to-edge square photos, the person and the time over each photo, and nothing in the way".
 // Pagination is automatic; the undrawn More control is absent.
 useEffect(()=>{
  const node=sentinel.current;if(!node||!next)return;
  const observer=new IntersectionObserver(entries=>{intersecting.current=entries.some(entry=>entry.isIntersecting);if(intersecting.current)void more();});
  const resume=()=>{if(intersecting.current)void more();};
  window.addEventListener('online',resume);window.addEventListener('focus',resume);
  observer.observe(node);return()=>{observer.disconnect();window.removeEventListener('online',resume);window.removeEventListener('focus',resume);};
 },[next,more]);
 return <div className="flex flex-col desktop:grid desktop:grid-cols-2 desktop:gap-4">
  {cards.map((card,index)=>{
   if(!card.photos[0])return null;
   const hours=Math.floor((readAt-Date.parse(card.eaten_at))/3_600_000);
   return <article key={card.id} className="min-w-0 overflow-hidden">
    <PublicMealPreview card={card} priority={index<2} exampleLabel={card.example?front('example'):undefined}
     relativeTime={hours>=1&&hours<24?front('hourAge',{hours}):undefined}/>
   </article>;
  })}
  {!cards.length&&<p role="status" className="px-screen-x py-8 text-detail text-muted desktop:col-span-2">{f('publicEmpty')}</p>}
  {error&&<p role="alert" className="px-screen-x text-detail text-muted desktop:col-span-2">{t('loadFailed')}</p>}
  <div ref={sentinel} className="h-px desktop:col-span-2" aria-hidden="true"/>
 </div>;
}
