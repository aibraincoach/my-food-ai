'use client';
import {useTranslations} from 'next-intl';
import {useCallback,useEffect,useRef,useState} from 'react';
import {ProfileGridTiles} from './ProfileGridTiles';
import type {GridPage} from '@/lib/posts/grid';
export function ProfileGrid({initialPage}:{initialPage:GridPage}){
 const t=useTranslations('profile'),te=useTranslations('errors');
 const[page,setPage]=useState(initialPage),[loading,setLoading]=useState(false),[error,setError]=useState(false);
 const sentinel=useRef<HTMLDivElement>(null),inFlight=useRef<AbortController|null>(null),generation=useRef(0),dirty=useRef(false),initial=useRef(initialPage);
 // Existing owners refresh SSR on mutations/readiness. Invalidate pages, not router reads.
 useEffect(()=>{const mark=()=>{dirty.current=true;generation.current++;inFlight.current?.abort();inFlight.current=null;setLoading(false);};const names=['post-created','post-updated','post-deleted','post-readiness'];for(const name of names)window.addEventListener(name,mark);return()=>{for(const name of names)window.removeEventListener(name,mark);inFlight.current?.abort();};},[]);
 useEffect(()=>{
  if(initial.current===initialPage)return;initial.current=initialPage;
  if(!dirty.current)return;dirty.current=false;generation.current++;inFlight.current?.abort();inFlight.current=null;setPage(initialPage);setLoading(false);setError(false);
 },[initialPage]);
 const more=useCallback(async()=>{
  if(dirty.current||!page.next||inFlight.current)return;const cursor=page.next,controller=new AbortController(),version=generation.current;inFlight.current=controller;setLoading(true);setError(false);
  try{const response=await fetch('/api/profile/posts?cursor='+encodeURIComponent(cursor),{signal:controller.signal});if(!response.ok)throw Error('page');const next=await response.json()as GridPage;
   if(version===generation.current&&!controller.signal.aborted)setPage(prior=>{const ids=new Set(prior.posts.map(post=>post.id));return{posts:[...prior.posts,...next.posts.filter(post=>!ids.has(post.id))],next:next.next};});
  }catch{if(!controller.signal.aborted&&version===generation.current)setError(true);}finally{if(version===generation.current){inFlight.current=null;setLoading(false);}}
 },[page.next]);
 useEffect(()=>{const node=sentinel.current;if(!node||!page.next||loading||error)return;const observer=new IntersectionObserver(entries=>{if(entries.some(entry=>entry.isIntersecting))void more();});observer.observe(node);return()=>observer.disconnect();},[page.next,loading,error,more]);
 return <ProfileGridTiles posts={page.posts} complete={!page.next} labels={{openPost:t('openPost'),meal:t('meal'),analyseFailed:t('analyseFailed'),needsInput:t('needsInput'),processing:t('processing')}}>
  {page.next&&<div className="col-span-3 min-h-px" ref={sentinel}>{loading?<p role="status" className="p-inset text-detail text-muted">{t('loading')}</p>:null}{error?<div role="alert" className="p-inset text-detail"><p>{t('loadFailed')}</p><button className="min-h-tap underline" onClick={()=>void more()}>{te('tryAgain')}</button></div>:null}</div>}
 </ProfileGridTiles>;
}
