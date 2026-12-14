'use client';
import {Icon} from '@/components/ui/Icon';
import Link from 'next/link';
import MealGrid from '@/components/MealGrid';
import {useRef,useState,useEffect,type ReactNode} from 'react';
import {useTranslations} from 'next-intl';
import PostCard from '@/components/PostCard';
import {socialCardPost} from '@/lib/social/card';
import type {SharedCard} from '@/lib/social/read';
/** Home passes continuation (Round 40) for joined people, shown once the followed
 * meals run out; a profile passes authorHandle. */
export default function SocialFeed({initial,next:initialNext,authorHandle,layout='list',continuation}:{initial:SharedCard[];next:string|null;authorHandle?:string;layout?:'list'|'grid';continuation?:ReactNode}){
 const t=useTranslations('social'),[cards,setCards]=useState(initial),[next,setNext]=useState(initialNext),[loading,setLoading]=useState(false),[error,setError]=useState(false),request=useRef<AbortController|null>(null);
 useEffect(()=>()=>{request.current?.abort();},[]);
 return <div className={layout==='grid'?'flex flex-col':'flex flex-col gap-5 py-4'}>{layout==='grid'?<MealGrid shared posts={cards.map(card=>{const post=socialCardPost(card);return{id:post.id,caption:post.caption,status:post.status,eaten_at:post.eaten_at,photoUrl:post.photoUrl??null,items:post.items??[],isDrink:false};})}/>:cards.map(card=><PostCard key={card.id} post={socialCardPost(card)} showDate/>)}{!cards.length&&!continuation&&<div role="status" className="flex flex-col items-center gap-3 px-screen-x pt-[180px] text-center">{authorHandle?<p className="text-[17px] font-semibold">{t('nothingShared')}</p>:<><span aria-hidden="true" className="mb-0.5 flex size-16 items-center justify-center rounded-circle bg-card"><Icon name="person-plus" size={30}/></span><p className="text-[17px] font-semibold">{t('followingEmptyTitle')}</p><p className="text-[14px] leading-[1.45]">{t('followingEmptyBody')}</p><Link href="/search?tab=people" className="mt-2 flex h-11 items-center justify-center rounded-field bg-text px-6 text-[14px] font-semibold text-surface">{t('findPeople')}</Link></>}</div>}
  {error&&<p role="alert" className="px-screen-x text-detail text-muted">{t('loadFailed')}</p>}
  {next&&<button disabled={loading} className="mx-screen-x min-h-tap rounded-field border border-line px-4 text-detail" onClick={async()=>{if(request.current)return;const controller=new AbortController();request.current=controller;setLoading(true);setError(false);try{const response=await fetch('/api/social?before='+encodeURIComponent(next)+(authorHandle?'&author='+encodeURIComponent(authorHandle):''),{signal:controller.signal});if(!response.ok)throw Error();const result=await response.json();if(!controller.signal.aborted){setCards(old=>[...old,...(result.cards as SharedCard[]).filter(card=>!old.some(existing=>existing.id===card.id))]);setNext(result.next);}}catch{if(!controller.signal.aborted)setError(true);}finally{if(request.current===controller){request.current=null;setLoading(false);}}}}>{loading?t('loading'):t('more')}</button>}
 {!next&&continuation}
 </div>;
}
