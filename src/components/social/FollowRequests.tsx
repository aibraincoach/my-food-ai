'use client';
import {useState,useSyncExternalStore} from 'react';
import Link from 'next/link';
import {useRouter} from 'next/navigation';
import {useTranslations} from 'next-intl';
import Avatar from '@/components/Avatar';
import {Icon} from '@/components/ui/Icon';
import UndoToast from '@/components/UndoToast';
import {createFollowRequestActions,type FollowRequestState} from '@/lib/social/follow-requests';
import type {SocialConnection} from './SocialSettings';
export default function FollowRequests({connections}:{connections:SocialConnection[]}){
 const ready=useSyncExternalStore(()=>()=>{},()=>true,()=>false);
 const t=useTranslations('social'),router=useRouter();
 const [states,setStates]=useState<Record<string,FollowRequestState>>({}),[error,setError]=useState(false),[busy,setBusy]=useState<string|null>(null),[toast,setToast]=useState<{handle:string;key:number}|null>(null);
 const [actions]=useState(()=>createFollowRequestActions({
  send:async(action,handle,keepalive)=>{const response=await fetch('/api/social/follow',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,handle}),keepalive});return response.ok;},
  onState:(handle,state)=>setStates(old=>({...old,[handle]:state})),onError:()=>setError(true),onCommit:()=>router.refresh(),onUndoExpired:handle=>setToast(old=>old?.handle===handle?null:old),
 }));
 // Keep acted rows on screen as drawn; the next page load uses the server list.
 const [initial]=useState(connections.filter(row=>row.direction==='incoming'&&row.status==='pending'));
 return <div>{initial.map(row=>{const state=states[row.handle]??'pending';return <div key={row.handle} className={'flex items-start gap-3 border-b border-hairline px-screen-x py-2.5 '+(state==='pending'?'min-h-[112px]':'min-h-[94px]')}>
  <Link href={'/people/'+encodeURIComponent(row.handle)} aria-label={row.handle}><Avatar handle={row.handle} publicUrl={row.avatar_url} sizePx={44}/></Link>
  <div className="min-w-0 flex-1"><Link href={'/people/'+encodeURIComponent(row.handle)} data-i18n-stored="handle" className="block truncate text-[14px] font-semibold leading-5">{row.handle}</Link><p className="mt-0.5 text-[13px] leading-[18px]">{t('wantsToFollow')}</p>
  {state==='pending'?<div className="mt-3 flex gap-2"><button type="button" disabled={!ready||busy===row.handle} className="h-9 rounded-field bg-text px-4 text-[14px] font-semibold text-surface disabled:opacity-50" onClick={async()=>{setError(false);setBusy(row.handle);await actions.approve(row.handle);setBusy(null);}}>{t('actions.approve')}</button><button type="button" disabled={!ready||busy===row.handle||toast!==null} className="h-9 rounded-field border border-line bg-white px-4 text-[14px] font-semibold" onClick={()=>{setError(false);if(actions.decline(row.handle))setToast({handle:row.handle,key:Date.now()});}}>{t('actions.decline')}</button></div>:<div className="mt-3 flex items-center gap-1.5 text-[13px] font-semibold leading-[18px]">{state==='approved'&&<Icon name="check" size={14}/>}<span>{t(state)}</span></div>}
  </div>
 </div>;})}{!initial.length&&<p className="px-screen-x py-6 text-detail text-muted">{t('noRequests')}</p>}{error&&<p role="alert" className="px-screen-x py-3 text-detail text-muted">{t('saveFailed')}</p>}{toast&&<UndoToast key={toast.key} placement="social" text={t('requestDeclined')} ms={5000} onUndo={()=>{actions.undo(toast.handle);setToast(null);}}/>}</div>;
}
