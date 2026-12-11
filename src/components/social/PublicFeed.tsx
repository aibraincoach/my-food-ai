'use client';
import {useCallback,useEffect,useRef,useState} from 'react';
import {useLocale,useTranslations} from 'next-intl';
import Link from 'next/link';
import {LocalTime} from '@/components/LocalTime';
import type {PublicFeedPage} from '@/lib/social/public-feed';
import Avatar from '@/components/Avatar';
import {formatNutrition,formatTotalEnergy,sumNutrition} from '@/lib/nutrition/totals';
import type {Locale} from '@/i18n/locales';
export default function PublicFeed({initial}:{initial:PublicFeedPage}){
 const t=useTranslations('social'),f=useTranslations('feed'),nutrition=useTranslations('nutrition'),locale=useLocale()as Locale;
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
 return <div className="flex flex-col">{cards.map((card,index)=>{if(!card.photos[0])return null;const totals=sumNutrition(card.items);return <article key={card.id} className="w-full overflow-hidden">
  <Link href={'/social/'+card.id} className="block">
   <div className="flex min-h-[52px] items-center gap-2 px-screen-x text-[14px]"><Avatar handle={card.handle} publicUrl={card.avatar_url} sizePx={32}/><span className="font-semibold" data-i18n-stored="handle">{card.handle}</span><span className="text-muted" aria-hidden="true">·</span><span className="text-[12px] text-muted"><LocalTime value={card.eaten_at}/></span></div>
   <div className="relative aspect-square w-full overflow-hidden">
   <img src={card.photos[0].url} alt="" width={card.photos[0].width??1080} height={card.photos[0].height??1080} loading={index===0?'eager':'lazy'} decoding="async" className="size-full object-cover"/>
   </div>
   <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-screen-x py-3"><p className="whitespace-nowrap"><span className="text-[28px] font-normal tracking-[-1px]">{formatTotalEnergy(totals,nutrition,locale)}</span><span className="ml-1 text-[12px] text-muted">kcal</span></p><p className="text-[12px]">{(['protein_g','carbs_g','fat_g']as const).map((key,i)=><span key={key}>{i>0?' · ':''}{formatNutrition(totals[key],nutrition,locale)} g {nutrition((['protein','carbs','fat']as const)[i])}</span>)}</p></div>
  </Link>
 </article>;})}
  {!cards.length&&<p role="status" className="px-screen-x py-8 text-detail text-muted">{f('publicEmpty')}</p>}
  {error&&<p role="alert" className="px-screen-x text-detail text-muted">{t('loadFailed')}</p>}
  <div ref={sentinel} className="h-px" aria-hidden="true"/>
 </div>;
}
