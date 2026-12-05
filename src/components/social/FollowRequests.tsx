'use client';
import {useRef,useState,useSyncExternalStore} from 'react';
import Link from 'next/link';
import {useRouter} from 'next/navigation';
import {useTranslations} from 'next-intl';
import Avatar from '@/components/Avatar';
import UndoToast from '@/components/UndoToast';
import {createFollowRequestActions,type FollowRequestState} from '@/lib/social/follow-requests';
import type {SocialConnection} from './SocialSettings';
export default function FollowRequests({connections}:{connections:SocialConnection[]}){
 const ready=useSyncExternalStore(()=>()=>{},()=>true,()=>false);
 const t=useTranslations('social'),router=useRouter();
 const [states,setStates]=useState<Record<string,FollowRequestState>>({}),[error,setError]=useState(false),[busy,setBusy]=useState<string|null>(null),[toast,setToast]=useState<{handle:string;key:number}|null>(null);
 const actions=useRef<ReturnType<typeof createFollowRequestActions>|null>(null);
 if(!actions.current)actions.current=createFollowRequestActions({
  send:async(action,handle,keepalive)=>{const response=await fetch('/api/social/follow',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,handle}),keepalive});return response.ok;},
  onState:(handle,state)=>setStates(old=>({...old,[handle]:state})),onError:()=>setError(true),onCommit:()=>router.refresh(),onUndoExpired:handle=>setToast(old=>old?.handle===handle?null:old),
 });
 // Keep acted rows on screen as drawn; the next page load uses the server list.
 const [initial]=useState(connections.filter(row=>row.direction==='incoming'&&row.status==='pending'));
 return <div className="px-screen-x">{initial.map(row=>{const state=states[row.handle]??'pending';return <div key={row.handle} className="flex min-h-[88px] items-center gap-3 border-b border-hairline py-3">
  <Link href={'/people/'+encodeURIComponent(row.handle)} aria-label={row.handle}><Avatar handle={row.handle} publicUrl={row.avatar_url} sizePx={44}/></Link>
  <div className="min-w-0 flex-1"><Link href={'/people/'+encodeURIComponent(row.handle)} data-i18n-stored="handle" className="block truncate text-[14px] font-semibold">{row.handle}</Link><p className="mt-1 text-[12px] leading-[17px] text-muted">{t('wantsToFollow')}</p></div>
  {state==='pending'?<div className="flex shrink-0 gap-2"><button type="button" disabled={!ready||busy===row.handle} className="h-8 rounded-field bg-text px-3 text-[12px] font-semibold text-surface disabled:opacity-50" onClick={async()=>{setError(false);setBusy(row.handle);await actions.current!.approve(row.handle);setBusy(null);}}>{t('actions.approve')}</button><button type="button" disabled={!ready||busy===row.handle} className="h-8 rounded-field border border-line bg-white px-3 text-[12px] font-semibold" onClick={()=>{setError(false);if(actions.current!.decline(row.handle))setToast({handle:row.handle,key:Date.now()});}}>{t('actions.decline')}</button></div>:<span className="text-[12px] text-muted">{t(state)}</span>}
 </div>;})}{!initial.length&&<p className="py-6 text-detail text-muted">{t('noRequests')}</p>}{error&&<p role="alert" className="py-3 text-detail text-muted">{t('saveFailed')}</p>}{toast&&<UndoToast key={toast.key} text={t('requestDeclined')} ms={5000} onUndo={()=>{actions.current!.undo(toast.handle);setToast(null);}}/>}</div>;
}
