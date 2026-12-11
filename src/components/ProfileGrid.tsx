'use client';
import {useTranslations} from 'next-intl';
import {useRouter} from 'next/navigation';
import {useCallback,useEffect,useRef,useState} from 'react';
import MealGrid from './MealGrid';
import type {GridPost,GridPage} from '@/lib/posts/grid';
// Return null only when an edit crosses a loaded neighbour (a real reorder).
export function patchGridPage(page:GridPage,id:string,patch:Partial<GridPost>):GridPage|null{
 const index=page.posts.findIndex(post=>post.id===id);if(index<0)return page;
 const post={...page.posts[index],...patch,id},posts=page.posts.slice();posts[index]=post;
 const time=(value:string)=>Date.parse(value)*1000+Number((/\.(\d+)/.exec(value)?.[1]??'').padEnd(6,'0').slice(3,6));
 const before=(a:GridPost,b:GridPost)=>time(a.eaten_at)>time(b.eaten_at)||(time(a.eaten_at)===time(b.eaten_at)&&a.id>b.id);
 if(patch.eaten_at!==undefined&&((index>0&&before(post,posts[index-1]))||(index+1<posts.length&&before(posts[index+1],post))))return null;
 // The cursor is the traversal frontier, not the current tail's identity.
 // An older tail could cross unseen rows; refresh rather than skipping them.
 if(page.next&&index===posts.length-1&&patch.eaten_at!==undefined&&before(page.posts[index],post))return null;
 return{posts,next:page.next};
}
export function ProfileGrid({initialPage}:{initialPage:GridPage}){
 const t=useTranslations('profile'),te=useTranslations('errors'),router=useRouter();
 const[page,setPage]=useState(initialPage),[loading,setLoading]=useState(false),[error,setError]=useState(false);
 const sentinel=useRef<HTMLDivElement>(null),inFlight=useRef<AbortController|null>(null),generation=useRef(0),pageVersion=useRef(0),dirty=useRef<'mutation'|'readiness'|null>(null),initial=useRef(initialPage),current=useRef(page),revisions=useRef(new Map<string,number>());
 // A tile refresh and a collection page have independent response versions.
 // SSR readiness refreshes patch tiles in place, retaining loaded pages and their
 // cursor. Structural mutations invalidate the collection.
 useEffect(()=>{
  const mutation=()=>{dirty.current='mutation';generation.current++;pageVersion.current++;inFlight.current?.abort();inFlight.current=null;setLoading(false);};
  const patch=(id:string,fields:Partial<GridPost>)=>{
   if(dirty.current==='mutation')return;
   const updated=patchGridPage(current.current,id,fields);if(!updated){mutation();return false;}
   pageVersion.current++;inFlight.current?.abort();inFlight.current=null;setLoading(false);
   current.current=updated;setPage(updated);dirty.current='readiness';return true;
  };
  const edit=(event:Event)=>{
   const detail=(event as CustomEvent).detail;
   const fields=detail?.patch;
   if(typeof detail?.id!=='string'||!fields||Object.keys(fields).some(key=>key!=='caption'&&key!=='eaten_at')||Object.values(fields).some(value=>typeof value!=='string')){mutation();return;}
   revisions.current.set(detail.id,(revisions.current.get(detail.id)??0)+1);
   patch(detail.id,fields);
  };
  const readiness=(event:Event)=>{
   pageVersion.current++;inFlight.current?.abort();inFlight.current=null;setLoading(false);
   if(dirty.current!=='mutation')dirty.current='readiness';
   const detail=(event as CustomEvent).detail;
   if(typeof detail?.id!=='string'||!detail.row||!current.current.posts.some(post=>post.id===detail.id)||dirty.current==='mutation')return;
   const id=detail.id,revision=(revisions.current.get(id)??0)+1,version=generation.current;revisions.current.set(id,revision);
   // Realtime posts rows omit media and nutrition. Fetch the actual GridPost;
   // a later edit or structural invalidation always wins over this response.
   void fetch('/api/profile/posts?post_id='+encodeURIComponent(id)).then(async response=>{
    if(!response.ok)return;const data=await response.json();
    if(version===generation.current&&revisions.current.get(id)===revision&&data.post?.id===id&&patch(id,data.post)===false)router.refresh();
   }).catch(()=>{});
  };
  const listeners:[string,(event:Event)=>void][]=[['post-created',mutation],['post-deleted',mutation],['post-updated',edit],['post-readiness',readiness]];
  for(const[name,listener]of listeners)window.addEventListener(name,listener);
  return()=>{generation.current++;pageVersion.current++;for(const[name,listener]of listeners)window.removeEventListener(name,listener);inFlight.current?.abort();};
 },[]);
 useEffect(()=>{
  if(initial.current===initialPage)return;initial.current=initialPage;
  pageVersion.current++;inFlight.current?.abort();inFlight.current=null;setLoading(false);
  const change=dirty.current??'readiness';dirty.current=null;
  if(change==='readiness'){const refreshed=new Map(initialPage.posts.map(post=>[post.id,post]));current.current={posts:current.current.posts.map(post=>refreshed.get(post.id)??post),next:current.current.next};setPage(current.current);}
  else{generation.current++;current.current=initialPage;setPage(initialPage);}
  setError(false);
 },[initialPage]);
 const more=useCallback(async()=>{
  if(dirty.current==='mutation'||!current.current.next||inFlight.current)return;const cursor=current.current.next,controller=new AbortController(),version=pageVersion.current;inFlight.current=controller;setLoading(true);setError(false);
  try{const response=await fetch('/api/profile/posts?cursor='+encodeURIComponent(cursor),{signal:controller.signal});if(!response.ok)throw Error('page');const next=await response.json()as GridPage;
   if(version===pageVersion.current&&!controller.signal.aborted){const prior=current.current,ids=new Set(prior.posts.map(post=>post.id));current.current={posts:[...prior.posts,...next.posts.filter(post=>!ids.has(post.id))],next:next.next};setPage(current.current);}
  }catch{if(!controller.signal.aborted&&version===pageVersion.current)setError(true);}finally{if(version===pageVersion.current){inFlight.current=null;setLoading(false);}}
 },[]);
 useEffect(()=>{const node=sentinel.current;if(!node||!page.next||loading||error)return;const observer=new IntersectionObserver(entries=>{if(entries.some(entry=>entry.isIntersecting))void more();});observer.observe(node);return()=>observer.disconnect();},[page.next,loading,error,more]);
 return <MealGrid posts={page.posts} complete={!page.next}>
  {page.next&&<div className="col-span-3 min-h-px" ref={sentinel}>{loading?<p role="status" className="p-inset text-detail text-muted">{t('loading')}</p>:null}{error?<div role="alert" className="p-inset text-detail"><p>{t('loadFailed')}</p><button className="min-h-tap underline" onClick={()=>void more()}>{te('tryAgain')}</button></div>:null}</div>}
 </MealGrid>;
}
