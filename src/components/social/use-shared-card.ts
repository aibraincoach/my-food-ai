'use client';
import {useEffect,useRef,useState} from 'react';
import {abortSignals} from '@/lib/cancellation';
import {numbersOf} from '@/lib/social/shared-numbers';
import type {SharedCard} from '@/lib/social/read';
// Most meals are ready after 20 to 40 seconds: looks at 10, 20 and 35 s, then further apart, then the next visit shows the rest.
export const LOOK_AGAIN_MS=[10_000,10_000,15_000,30_000,60_000,120_000] as const;
export const waitsForMore=(card:SharedCard)=>!card.group&&(['coming','updating'].includes(numbersOf(card))||Boolean(card.pending_photos?.length));
/** Someone else's meal as it is now. Asks again only while something is missing and the card is on screen.
 * The reader needs an account, so a visitor or a first-meal guest sees the rest on the next visit. */
export function useSharedCard(initial:SharedCard,joined=true){
 const [fresh,setFresh]=useState<{from:SharedCard;card:SharedCard}|null>(null),element=useRef<HTMLDivElement|null>(null),looks=useRef(0);
 const card=fresh?.from===initial?fresh.card:initial,waits=joined&&waitsForMore(card);
 useEffect(()=>{
  if(!waits||!element.current)return;
  const gone=new AbortController();let timer:ReturnType<typeof setTimeout>|undefined,seen=false;
  const plan=()=>{clearTimeout(timer);timer=undefined;const wait=LOOK_AGAIN_MS[looks.current];if(seen&&!document.hidden&&wait!==undefined)timer=setTimeout(()=>void look(),wait);};
  const look=async()=>{
   looks.current++;const budget=abortSignals.scope([gone.signal],9000);
   try{
    const response=await fetch('/api/social/'+initial.id+'?unfinished=1',{cache:'no-store',signal:budget.signal});
    // Signed out, or the meal is gone or no longer shared: asking again can't help.
    if([401,403,404].includes(response.status))looks.current=LOOK_AGAIN_MS.length;
    const body=response.ok?await response.json() as {card?:SharedCard}:null;
    if(!gone.signal.aborted&&body?.card?.id===initial.id)setFresh({from:initial,card:{...body.card,follow_state:initial.follow_state}});
   }catch{/* The next look, or the next visit, shows it. */}
   finally{budget.dispose();if(!gone.signal.aborted)plan();}
  };
  const observer=new IntersectionObserver(entries=>{const now=entries.at(-1)?.isIntersecting===true;if(now!==seen){seen=now;plan();}});
  observer.observe(element.current);document.addEventListener('visibilitychange',plan);
  return()=>{gone.abort();clearTimeout(timer);observer.disconnect();document.removeEventListener('visibilitychange',plan);};
 },[waits,initial]);
 return{card,element};
}
