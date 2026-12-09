'use client';
import {useEffect,useRef,useState} from 'react';
import {useTranslations} from 'next-intl';
import PostCard from '@/components/PostCard';
import {socialCardPost} from '@/lib/social/card';
import type {PublicFeedPage} from '@/lib/social/public-feed';
export default function PublicFeed({initial}:{initial:PublicFeedPage}){
 const t=useTranslations('social'),f=useTranslations('feed');
 const [cards,setCards]=useState(initial.cards),[next,setNext]=useState(initial.next),[loading,setLoading]=useState(false),[error,setError]=useState(false);
 const request=useRef<AbortController|null>(null);
 useEffect(()=>()=>request.current?.abort(),[]);
 const more=async()=>{
  if(request.current||!next)return;const controller=new AbortController();request.current=controller;setLoading(true);setError(false);
  try{const response=await fetch('/api/public-feed?before='+encodeURIComponent(next),{cache:'no-store',signal:controller.signal});if(!response.ok)throw Error();const result=await response.json() as PublicFeedPage;if(!Array.isArray(result.cards)||result.cards.some(card=>card.visibility!=='everyone')||(result.next!==null&&typeof result.next!=='string'))throw Error();if(!controller.signal.aborted){setCards(old=>[...old,...result.cards.filter(card=>!old.some(existing=>existing.id===card.id))]);setNext(result.next);}}
  catch{if(!controller.signal.aborted)setError(true);}
  finally{if(request.current===controller){request.current=null;setLoading(false);}}
 };
 return <div className="flex flex-col gap-5 py-4">{cards.map((card,index)=><PostCard key={card.id} post={socialCardPost(card)} showDate priority={index===0} publicReadOnly/>)}
  {!cards.length&&<p role="status" className="px-screen-x py-8 text-detail text-muted">{f('publicEmpty')}</p>}
  {error&&<p role="alert" className="px-screen-x text-detail text-muted">{t('loadFailed')}</p>}
  {next&&<button disabled={loading} className="mx-screen-x min-h-tap rounded-field border border-line px-4 text-detail" onClick={()=>void more()}>{loading?t('loading'):t('more')}</button>}
 </div>;
}
