'use client';
import {useRef,useState,useEffect} from 'react';
import {useTranslations} from 'next-intl';
import PostCard from '@/components/PostCard';
import {socialCardPost} from '@/lib/social/card';
import type {SharedCard} from '@/lib/social/read';
export default function SocialFeed({initial,next:initialNext}:{initial:SharedCard[];next:string|null}){
 const t=useTranslations('social'),[cards,setCards]=useState(initial),[next,setNext]=useState(initialNext),[loading,setLoading]=useState(false),[error,setError]=useState(false),request=useRef<AbortController|null>(null);
 useEffect(()=>()=>{request.current?.abort();},[]);
 return <div className="flex flex-col gap-5 py-4">{cards.map(card=><PostCard key={card.id} post={socialCardPost(card)} showDate/>)}{!cards.length&&<p role="status" className="px-screen-x text-detail text-muted">{t('empty')}</p>}
  {error&&<p role="alert" className="px-screen-x text-detail text-muted">{t('loadFailed')}</p>}
  {next&&<button disabled={loading} className="mx-screen-x min-h-tap rounded-field border border-line px-4 text-detail" onClick={async()=>{if(request.current)return;const controller=new AbortController();request.current=controller;setLoading(true);setError(false);try{const response=await fetch('/api/social?before='+encodeURIComponent(next),{signal:controller.signal});if(!response.ok)throw Error();const result=await response.json();if(!controller.signal.aborted){setCards(old=>[...old,...(result.cards as SharedCard[]).filter(card=>!old.some(existing=>existing.id===card.id))]);setNext(result.next);}}catch{if(!controller.signal.aborted)setError(true);}finally{if(request.current===controller){request.current=null;setLoading(false);}}}}>{loading?t('loading'):t('more')}</button>}
 </div>;
}
