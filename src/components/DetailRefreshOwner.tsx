'use client';
import{useEffect,useState,type ReactNode}from'react';
import{useRouter}from'next/navigation';
import{createClient}from'@/lib/supabase/client';
import{detailReadinessUpdate,type DetailReadinessSnapshot}from'@/lib/posts/detail-readiness';
import{onTabReturn}from'@/lib/client/tab-return';
// The detail's server snapshot is authoritative. Children never preflight it.
// A desktop detail uses the tab's channel; a standalone page owns only its post.
export default function DetailRefreshOwner({postId,snapshot,desktopModal=false,children}:{postId:string;snapshot:DetailReadinessSnapshot;desktopModal?:boolean;children:ReactNode}){
 const router=useRouter();
 const [seedSnapshot]=useState(snapshot);
 useEffect(()=>{
  let last=seedSnapshot;
  const changed=(event:Event)=>{const detail=(event as CustomEvent<{id?:string;row?:Record<string,unknown>}>).detail;if(detail?.id!==postId)return;event.preventDefault();if(detail.row){const update=detailReadinessUpdate(last,detail.row);last=update.snapshot;if(!update.changed)return;}router.refresh();};
  const deleted=(event:Event)=>{if((event as CustomEvent<{id?:string}>).detail?.id===postId)router.replace('/');};
  window.addEventListener('post-readiness',changed);window.addEventListener('post-created',changed);window.addEventListener('post-deleted',deleted);
  const stopReturn=onTabReturn(()=>router.refresh());
  const db=desktopModal?null:createClient();
  let connected=false,disconnected=false;
  const channel=db?.channel(`detail-readiness-${postId}`).on('postgres_changes',{event:'UPDATE',schema:'public',table:'posts',filter:`id=eq.${postId}`},payload=>window.dispatchEvent(new CustomEvent('post-readiness',{cancelable:true,detail:{id:postId,row:payload.new}}))).subscribe(connection=>{if(connection!=='SUBSCRIBED'){if(['CHANNEL_ERROR','TIMED_OUT','CLOSED'].includes(connection))disconnected=true;return;}if(!connected){connected=true;disconnected=false;if(!['ready','failed','needs_input'].includes(String(seedSnapshot.status)))router.refresh();}else if(disconnected){disconnected=false;router.refresh();}});
  return()=>{stopReturn();window.removeEventListener('post-readiness',changed);window.removeEventListener('post-created',changed);window.removeEventListener('post-deleted',deleted);if(db&&channel)void db.removeChannel(channel);};
 },[postId,desktopModal,router,seedSnapshot]);
 return <>{children}</>;
}
