'use client';
import {useEffect,useRef,useState} from 'react';
import {useTranslations} from 'next-intl';
import PostCard from '@/components/PostCard';
import UndoToast from '@/components/UndoToast';
import {ActionButton} from '@/components/ui/ActionButton';
import {Icon} from '@/components/ui/Icon';
import {socialCardPost} from '@/lib/social/card';
import type {DiscoverCard} from '@/lib/social/discover-read';

// The cursor for page one, when Home didn't read it: the sentinel reads it like any page.
const FIRST_PAGE='';
type FollowState=DiscoverCard['follow_state']|'accepted';

/** Home after the people you follow (Round 40): public meals from people you
 * don't follow, newest first, loading more as the last card comes into view.
 * initial: the server's first page, null when that read failed, or undefined
 * when the followed meals had more pages and page one is read on arrival. */
export default function DiscoverContinuation({initial,next:initialNext,caughtUp}:{initial?:DiscoverCard[]|null;next:string|null;caughtUp:boolean|null}){
 const t=useTranslations('social'),tf=useTranslations('feed');
 const [cards,setCards]=useState(initial??[]),[next,setNext]=useState<string|null>(initial===undefined?FIRST_PAGE:initialNext);
 // A failed first read starts in the drawn failure state; Try again reads page one.
 const [failed,setFailed]=useState(initial===null),[loading,setLoading]=useState(initial===undefined);
 const [follows,setFollows]=useState<Record<string,FollowState>>({}),[pendingFollow,setPendingFollow]=useState<string|null>(null);
 const [followFailure,setFollowFailure]=useState(0);
 const request=useRef<AbortController|null>(null),sentinel=useRef<HTMLDivElement|null>(null),followInflight=useRef(false);
 // Callers show loading first; load itself sets state only once the read settles.
 const load=async(cursor:string|null)=>{
  if(request.current)return;
  const controller=new AbortController();request.current=controller;
  try{
   const response=await fetch('/api/social/discover'+(cursor?'?before='+encodeURIComponent(cursor):''),{signal:controller.signal});
   if(!response.ok)throw Error();
   const result=await response.json() as {cards:DiscoverCard[];next:string|null};
   if(!controller.signal.aborted){setCards(old=>[...old,...result.cards.filter(card=>!old.some(existing=>existing.id===card.id))]);setNext(result.cards.length?result.next:null);}
  }catch{if(!controller.signal.aborted)setFailed(true);}
  finally{if(request.current===controller){request.current=null;setLoading(false);}}
 };
 const more=(cursor:string|null)=>{if(request.current)return;setLoading(true);setFailed(false);void load(cursor);};
 useEffect(()=>()=>{request.current?.abort();request.current=null;},[]);
 useEffect(()=>{
  const target=sentinel.current;if(!target||next===null||failed)return;
  const observer=new IntersectionObserver(entries=>{if(entries.some(entry=>entry.isIntersecting))more(next);},{rootMargin:'600px 0px'});
  observer.observe(target);return()=>observer.disconnect();
 });
 const follow=async(handle:string)=>{
  if(followInflight.current)return;followInflight.current=true;setPendingFollow(handle);
  try{
   const response=await fetch('/api/social/follow',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'request',handle})});
   if(!response.ok)throw Error();
   const data=await response.json() as {result?:string};
   if(data.result!=='accepted'&&data.result!=='pending')throw Error();
   setFollows(old=>({...old,[handle]:data.result as 'accepted'|'pending'}));
  }catch{setFollowFailure(count=>count+1);}
  finally{followInflight.current=false;setPendingFollow(null);}
 };
 const stateOf=(card:DiscoverCard):FollowState=>follows[card.handle]??card.follow_state;
 // caughtUp is null when the follow read failed: the neutral heading, no claim either way.
 return <section aria-labelledby="discover-heading" className="flex flex-col">
  {caughtUp?<>
   <div className="flex flex-col items-center gap-1 px-screen-x pb-3 pt-[14px] text-center">
    <span aria-hidden="true" className="h-px w-full bg-hairline"/>
    <p className="flex items-center gap-2 pt-[10px] text-[15px] font-semibold"><Icon name="check" size={18}/>{t('caughtUpTitle')}</p>
    <p className="max-w-[300px] text-[13px] leading-[1.45] text-muted">{t('caughtUpBody')}</p>
   </div>
   <h2 id="discover-heading" className="px-screen-x pb-[6px] pt-2 text-[15px] font-semibold">{t('morePublicMeals')}</h2>
  </>:caughtUp===null?<h2 id="discover-heading" className="px-screen-x pb-[6px] pt-[6px] text-[15px] font-semibold">{t('morePublicMeals')}</h2>
  :<div className="flex flex-col gap-[2px] px-screen-x pb-1 pt-[6px]">
   <h2 id="discover-heading" className="text-[15px] font-semibold">{t('publicMeals')}</h2>
   <p className="text-[13px] leading-[1.45] text-muted">{t('publicMealsBody')}</p>
  </div>}
  <div className="flex flex-col gap-5 pt-1">
   {cards.map(card=>{const state=stateOf(card);return <PostCard key={card.id} post={socialCardPost(card)} showDate headerAction={
    state==='accepted'?<span className="flex h-11 items-center px-4 text-[14px] font-semibold text-muted">{t('following')}</span>
    :<ActionButton variant={state==='pending'?'secondary':'primary'} className={`h-11 min-h-11! w-auto px-4 text-[14px] ${state==='pending'?'text-muted':''}`} busyLabel={t('loading')} pending={pendingFollow===card.handle} disabled={state==='pending'} onClick={()=>void follow(card.handle)}>{state==='pending'?t('requested'):t('actions.request')}</ActionButton>
   }/>;})}
  </div>
  {!cards.length&&next===null&&!failed&&!loading&&<p className="px-screen-x py-[18px] text-[14px] text-muted">{tf('publicEmpty')}</p>}
  {loading&&<div role="status" className="flex flex-col gap-3 px-screen-x pt-5"><div aria-hidden="true" className="h-[250px] rounded-[14px] bg-card"/><p className="text-[14px] text-muted">{tf('loadingPage')}</p></div>}
  {failed&&!loading&&<div className="flex flex-col items-start">
   <p role="alert" className="flex items-center gap-[10px] px-screen-x py-[18px] text-[14px] leading-[1.45]"><span aria-hidden="true" className="size-2 flex-none rounded-full bg-accent"/>{tf('moreMealsFailed')}</p>
   <ActionButton variant="secondary" className="mx-screen-x h-11 min-h-11! text-[14px]" busyLabel={t('loading')} onClick={()=>more(next)}>{tf('tryAgain')}</ActionButton>
  </div>}
  {next!==null&&!failed&&<div ref={sentinel} aria-hidden="true" className="h-px"/>}
  {followFailure>0&&<UndoToast key={followFailure} text={t('followSendFailed')} ms={4000} placement="social" tone="error"/>}
 </section>;
}
