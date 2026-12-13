'use client';
import {useEffect,useRef,useState,type ReactNode} from 'react';
import Link from '@/components/DeferredPrefetchLink';
import {useRouter} from 'next/navigation';
import {sendFeedback,StaleFeedbackError} from '@/lib/posts/feedback';
import {createTapController} from '@/lib/posts/tap';
import {Icon} from '@/components/ui/Icon';
import {openPost} from '@/lib/posts/open-post';
const openTarget=(router:ReturnType<typeof useRouter>,target:string)=>{const id=target.match(/^\/posts\/([0-9a-f-]{36})/i)?.[1];if(id){openPost(id,target,router);return;}router.push(target);};
// The tap controller defers ordinary pointer navigation so a double tap can act on the photo.
export default function DoubleTap({postId,modelCommentId,fingerprint,href,children,onDoubleTap,label}:{postId:string;modelCommentId:string|null;fingerprint:string|null;href?:string;children:ReactNode;onDoubleTap?:()=>void;label?:string}){
 const router=useRouter();const pending=useRef(false);const timer=useRef<ReturnType<typeof setTimeout>|null>(null);
 const [shown,setShown]=useState(false);
 const vote=()=>{
  if(onDoubleTap){onDoubleTap();return;}
  if(!modelCommentId||!fingerprint||pending.current)return;
  pending.current=true;
  void sendFeedback(postId,'up',modelCommentId,fingerprint).then(()=>{setShown(true);if(timer.current)clearTimeout(timer.current);timer.current=setTimeout(()=>setShown(false),600);}).catch(error=>{const stale=error instanceof StaleFeedbackError;window.dispatchEvent(new CustomEvent('feedback-error',{detail:{postId,stale}}));if(stale)router.refresh();}).finally(()=>{pending.current=false;});
 };
 const latest=useRef({vote,open:(target:string)=>openTarget(router,target)});
 const controller=useRef<ReturnType<typeof createTapController>|null>(null);
 useEffect(()=>{latest.current={vote,open:(target:string)=>openTarget(router,target)};});
 useEffect(()=>{
  const created=createTapController({preview:target=>{const id=target.match(/^\/posts\/([0-9a-f-]{36})/i)?.[1];if(id)window.dispatchEvent(new CustomEvent('post-open-preview',{detail:{id}}));},cancelPreview:()=>window.dispatchEvent(new Event('post-open-cancel')),now:()=>performance.now(),open:(target)=>latest.current.open(target),vote:()=>latest.current.vote()});
  controller.current=created;
  return()=>{created.dispose();controller.current=null;if(timer.current)clearTimeout(timer.current);};
 },[]);
 return <div data-tap-control={href || modelCommentId && fingerprint ? "" : undefined} className={onDoubleTap?"relative h-full w-full touch-manipulation":"relative h-full w-full"} onPointerDown={e=>{if(e.isPrimary&&e.button===0&&!e.metaKey&&!e.ctrlKey&&!e.shiftKey&&!e.altKey)controller.current?.down(e.clientX,e.clientY);}}
  onPointerCancel={()=>controller.current?.cancel()}
  onPointerUp={e=>{if(e.isPrimary&&e.button===0)controller.current?.up(e.clientX,e.clientY,{canVote:Boolean(onDoubleTap||modelCommentId&&fingerprint),href});}}>
  {onDoubleTap&&href?<Link href={href} aria-label={label} className="block size-full" onClick={event=>{
   if(event.detail>0&&!event.metaKey&&!event.ctrlKey&&!event.shiftKey&&!event.altKey)event.preventDefault();
  }}>{children}</Link>:children}
  {!onDoubleTap&&<span aria-hidden="true" className={`pointer-events-none absolute inset-0 flex items-center justify-center text-white transition-opacity duration-300 ${shown?'opacity-100':'opacity-0'}`}><Icon name="thumb" size={48}/></span>}
 </div>;
}
