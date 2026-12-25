'use client';
import {useEffect,useRef,useState} from 'react';
import {useRouter} from 'next/navigation';
import {OWNER_CONNECTIONS_OPEN,ownerConnectionDate,ownerLastUsedText,type OwnerAgentConnection} from '@/lib/agents/owner-connection';
import {createOwnerAgentAction,revokeOwnerAgentAction} from './owner-agents-actions';
import type {Locale} from '@/i18n/locales';
export type OwnerAgentCopy={
 ownerAgentsHeading:string;ownerAgentsIntro:string;ownerAgentsWarning:string;ownerAgentsCanRead:string;ownerAgentsCannotChange:string;
 ownerAgentsConnectAnother:string;ownerAgentsConnect:string;ownerAgentsName:string;ownerAgentsNamePlaceholder:string;ownerAgentsNameHint:string;
 ownerAgentsCreate:string;ownerAgentsCancel:string;ownerAgentsCreating:string;ownerAgentsCreatedTitle:string;ownerAgentsCopyNow:string;ownerAgentsAddress:string;
 ownerAgentsCopyAddress:string;ownerAgentsCopied:string;ownerAgentsCopyFailed:string;ownerAgentsShownOnce:string;ownerAgentsStep1:string;ownerAgentsStep2:string;
 ownerAgentsDone:string;ownerAgentsHiddenAfter:string;ownerAgentsLeaveBeforeCopy:string;ownerAgentsRevokeDone:string;ownerAgentsActive:string;ownerAgentsRevoked:string;
 ownerAgentsCreatedStamp:string;ownerAgentsLastUsed:string;ownerAgentsNeverUsed:string;ownerAgentsRevoke:string;ownerAgentsRevokeTitle:string;
 ownerAgentsRevokeExplanation:string;ownerAgentsRevokeConnection:string;ownerAgentsConnectionRevoked:string;ownerAgentsEmptyTitle:string;ownerAgentsEmptyBody:string;
 ownerAgentsCreateFailed:string;ownerAgentsRevokeFailed:string;
};
/** Escape closes Connect and Revoke, except while a request is running.
 * In Created it does what Done does, and never drops an uncopied key silently:
 * uncopied shows the warning, and a second Escape dismisses the warning. */
export function ownerDialogEscapeKey(state:{which:'creating'|'created'|'revoke';copied:boolean;busy:boolean;leaving?:boolean}|null):'dismiss'|'warn-leaving'|'dismiss-warning'|null{
 if(!state||state.busy)return null;
 if(state.which==='created')return state.copied?'dismiss':state.leaving?'dismiss-warning':'warn-leaving';
 return 'dismiss';
}
type Created={id:string;name:string;token:string;mode:'read_only'|'read_write';access_kind:'owner';expires_at:string|null};
export const fill=(template:string,values:Record<string,string>)=>Object.entries(values).reduce((text,[key,value])=>text.replace('{'+key+'}',()=>value),template);
export function OwnerConnectionWarning({text}:{text:string}){
 return <div role="note" className="flex gap-3 rounded-field border border-accent-deep bg-card p-3 text-detail leading-[1.5]">
  <span aria-hidden="true" className="flex size-6 shrink-0 items-center justify-center rounded-full border border-accent-deep font-bold text-accent-deep">{String.fromCharCode(33)}</span>
  <p>{text}</p>
 </div>;
}
export default function OwnerAgentConnections({connections:initialConnections,asOf,zone,locale,copy}:{connections:OwnerAgentConnection[];asOf:string;zone:string;locale:Locale;copy:OwnerAgentCopy}){
 const router=useRouter();
 const [connections,setConnections]=useState(initialConnections);
 const [creating,setCreating]=useState(false);
 const [name,setName]=useState('');
 const [pending,setPending]=useState(false);
 const [createError,setCreateError]=useState('');
 const [created,setCreated]=useState<Created|null>(null);
 const [copied,setCopied]=useState(false);
 const [copyError,setCopyError]=useState('');
 const [leaving,setLeaving]=useState(false);
 const [revokeTarget,setRevokeTarget]=useState<OwnerAgentConnection|null>(null);
 const [revokeError,setRevokeError]=useState('');
 const [revokePending,setRevokePending]=useState(false);
 const [toast,setToast]=useState(false);
 useEffect(()=>{if(!toast)return;const timer=setTimeout(()=>setToast(false),3000);return()=>clearTimeout(timer);},[toast]);
 const leaveRef=useRef<HTMLDivElement|null>(null);
 useEffect(()=>{if(!leaving)return;leaveRef.current?.scrollIntoView({block:'nearest'});leaveRef.current?.focus({preventScroll:true});},[leaving]);

 const now=new Date(asOf);
 // Round 110 draws this sheet with the address and the key apart; it can't open before that.
 const address=created?.token??'';
 const finishCreated=(revoked=false)=>{
  if(created)setConnections(rows=>rows.some(row=>row.id===created.id)?rows:[{id:created.id,name:created.name,token_last4:created.token.slice(-4),created_at:new Date().toISOString(),last_used_at:null,revoked_at:revoked?new Date().toISOString():null},...rows]);
  setCreated(null);setLeaving(false);setCopied(false);setCopyError('');setName('');router.refresh();
 };
 const copyAddress=async()=>{
  if(!created)return;
  try{await navigator.clipboard.writeText(address);setCopied(true);setCopyError('');setLeaving(false);}
  catch{setCopyError(copy.ownerAgentsCopyFailed);}
 };
 const submitCreate=async(event:React.FormEvent)=>{
  event.preventDefault();if(pending||!name.trim())return;setPending(true);setCreateError('');
  try{
   const result=await createOwnerAgentAction(name);
   if('message_code' in result){setCreateError(copy.ownerAgentsCreateFailed);return;}
   setCreated({id:result.id,name:result.name,token:result.token,mode:'read_only',access_kind:'owner',expires_at:result.expires_at??null});
   setCreating(false);setCopied(false);setCopyError('');setLeaving(false);
  }catch{setCreateError(copy.ownerAgentsCreateFailed);}finally{setPending(false);}
 };
 const confirmRevoke=async()=>{
  if(!revokeTarget||revokePending)return;setRevokePending(true);setRevokeError('');
  try{
   const result=await revokeOwnerAgentAction(revokeTarget.id);
   if('message_code' in result){setRevokeError(copy.ownerAgentsRevokeFailed);return;}
   const at=new Date().toISOString();
   setConnections(rows=>rows.map(row=>row.id===revokeTarget.id?{...row,revoked_at:at}:row));
   setRevokeTarget(null);setToast(true);router.refresh();
  }catch{setRevokeError(copy.ownerAgentsRevokeFailed);}finally{setRevokePending(false);}
 };
 const revokeBeforeLeaving=async()=>{
  if(!created||revokePending)return;setRevokePending(true);setCopyError('');
  try{
   const result=await revokeOwnerAgentAction(created.id);
   if('message_code' in result){setCopyError(copy.ownerAgentsRevokeFailed);return;}
   setToast(true);finishCreated(true);
  }catch{setCopyError(copy.ownerAgentsRevokeFailed);}finally{setRevokePending(false);}
 };
 useEffect(()=>{
  const dialog=created?{which:'created',copied,busy:revokePending} as const:revokeTarget?{which:'revoke',copied:false,busy:revokePending} as const:creating?{which:'creating',copied:false,busy:pending} as const:null;
  if(!dialog)return;
  const onKey=(event:KeyboardEvent)=>{
   if(event.key!=='Escape'||event.defaultPrevented)return;
   const action=ownerDialogEscapeKey({...dialog,leaving});
   if(action==='warn-leaving')setLeaving(true);
   else if(action==='dismiss-warning')setLeaving(false);
   else if(action==='dismiss'){
    if(dialog.which==='created')finishCreated();
    else if(dialog.which==='revoke')setRevokeTarget(null);
    else setCreating(false);
   }
  };
  document.addEventListener('keydown',onKey);
  return()=>document.removeEventListener('keydown',onKey);
 // eslint-disable-next-line react-hooks/exhaustive-deps
 },[creating,created,copied,revokeTarget,revokePending,pending,leaving]);
 return <section aria-labelledby="owner-agent-connections" className="space-y-4 border-t border-hairline pt-6">
  <div className="space-y-1">
   <h2 id="owner-agent-connections" className="text-sheet-title">{copy.ownerAgentsHeading}</h2>
   <p className="text-detail text-muted">{copy.ownerAgentsIntro}</p>
  </div>
  <OwnerConnectionWarning text={copy.ownerAgentsWarning}/>
  {connections.length===0?
   <div className="rounded-field border border-hairline p-5">
    <p className="font-semibold">{copy.ownerAgentsEmptyTitle}</p>
    {OWNER_CONNECTIONS_OPEN&&<p className="mt-1 text-detail text-muted">{copy.ownerAgentsEmptyBody}</p>}
    {OWNER_CONNECTIONS_OPEN&&<button type="button" onClick={()=>{setCreating(true);setCreateError('');}} className="mt-4 inline-flex min-h-tap items-center rounded-field bg-text px-4 font-semibold text-surface">{copy.ownerAgentsConnect}</button>}
   </div>
  :<>
   <ul className="divide-y divide-hairline">
    {connections.map(connection=>{
     const revoked=Boolean(connection.revoked_at);
     const lastUsed=ownerLastUsedText(locale,connection.last_used_at,zone,now);
     return <li key={connection.id} className="flex flex-wrap items-center justify-between gap-3 py-4">
      <div className="min-w-0 space-y-1">
       <div className="flex flex-wrap items-center gap-2">
        <span aria-hidden="true" className={revoked?'size-2.5 rounded-full border border-muted':'size-2.5 rounded-full bg-text'}/>
        <strong className="break-words">{connection.name}</strong>
        <span className="rounded-md bg-field px-2 py-0.5 text-meta text-muted">{revoked?copy.ownerAgentsRevoked:copy.ownerAgentsActive}</span>
       </div>
       <p className="text-meta text-muted">{fill(copy.ownerAgentsCreatedStamp,{date:ownerConnectionDate(locale,connection.created_at,zone),last4:connection.token_last4})}</p>
       <p className="text-meta text-muted">{lastUsed===null?copy.ownerAgentsNeverUsed:fill(copy.ownerAgentsLastUsed,{when:lastUsed})}</p>
      </div>
      {!revoked&&<button type="button" onClick={()=>{setRevokeTarget(connection);setRevokeError('');}} className="inline-flex min-h-tap items-center rounded-field border border-line px-3 font-semibold">{copy.ownerAgentsRevoke}</button>}
     </li>;
    })}
   </ul>
   {OWNER_CONNECTIONS_OPEN&&<button type="button" onClick={()=>{setCreating(true);setCreateError('');}} className="inline-flex min-h-tap items-center rounded-field bg-text px-4 font-semibold text-surface">{copy.ownerAgentsConnectAnother}</button>}
  </>}
  {creating&&!created&&<div role="dialog" aria-modal="true" aria-label={copy.ownerAgentsConnect} className="fixed inset-0 z-50 flex items-center justify-center bg-scrim-32 p-4">
   <form onSubmit={submitCreate} className="max-h-[calc(100dvh-2rem)] w-full max-w-md space-y-4 overflow-y-auto rounded-2xl bg-surface p-6">
    <h2 className="text-sheet-title">{copy.ownerAgentsConnect}</h2>
    <OwnerConnectionWarning text={copy.ownerAgentsWarning}/>
    <div className="space-y-1">
     <label htmlFor="owner-agent-name" className="text-meta font-semibold">{copy.ownerAgentsName}</label>
     <input id="owner-agent-name" value={name} maxLength={40} placeholder={copy.ownerAgentsNamePlaceholder} autoFocus onFocus={event=>event.currentTarget.select()} onChange={event=>setName(event.target.value)} className="min-h-tap w-full rounded-field border border-line bg-surface px-3"/>
     <p className="text-meta text-muted">{copy.ownerAgentsNameHint}</p>
    </div>
    <p className="text-detail">{copy.ownerAgentsCanRead}</p>
    <p className="text-detail text-muted">{copy.ownerAgentsCannotChange}</p>
    {createError&&<p role="alert" className="text-detail text-accent-deep">{createError}</p>}
    <div className="flex gap-3">
     <button type="submit" disabled={pending||!name.trim()} className="inline-flex min-h-tap flex-1 items-center justify-center rounded-field bg-text px-4 font-semibold text-surface disabled:opacity-50">{pending?copy.ownerAgentsCreating:copy.ownerAgentsCreate}</button>
     <button type="button" disabled={pending} onClick={()=>setCreating(false)} className="inline-flex min-h-tap items-center rounded-field border border-line px-4 font-semibold">{copy.ownerAgentsCancel}</button>
    </div>
   </form>
  </div>}
  {created&&<div role="dialog" aria-modal="true" aria-label={copy.ownerAgentsCreatedTitle} className="fixed inset-0 z-50 flex items-center justify-center bg-scrim-32 p-4">
   <div className="max-h-[calc(100dvh-2rem)] w-full max-w-md space-y-4 overflow-y-auto rounded-2xl bg-surface p-6">
    <h2 className="text-sheet-title">{copy.ownerAgentsCreatedTitle}</h2>
    <p className="text-detail">{copy.ownerAgentsCopyNow}</p>
    <textarea readOnly rows={3} aria-label={copy.ownerAgentsAddress} value={address} onFocus={event=>event.currentTarget.select()} onCopy={()=>{setCopied(true);setLeaving(false);}} className="w-full min-w-0 resize-none rounded-field border border-line bg-field p-3 font-mono text-meta"/>
    <button type="button" onClick={copyAddress} className="inline-flex min-h-tap items-center rounded-field bg-text px-4 font-semibold text-surface">{copied?copy.ownerAgentsCopied:copy.ownerAgentsCopyAddress}</button>
    {copyError&&<p role="alert" className="text-detail text-accent-deep">{copyError}</p>}
    <p className="text-meta text-muted">{copy.ownerAgentsShownOnce}</p>
    <OwnerConnectionWarning text={copy.ownerAgentsWarning}/>
    <ol className="list-inside list-decimal space-y-1 text-detail"><li>{copy.ownerAgentsStep1}</li><li>{copy.ownerAgentsStep2}</li></ol>
    <button type="button" onClick={()=>copied?finishCreated():setLeaving(true)} className="inline-flex min-h-tap items-center rounded-field border border-text px-4 font-semibold">{copy.ownerAgentsDone}</button>
    <p className="text-meta text-muted">{copy.ownerAgentsHiddenAfter}</p>
    {leaving&&<div ref={leaveRef} tabIndex={-1} role="alertdialog" aria-modal="true" aria-label={copy.ownerAgentsShownOnce} className="space-y-3 rounded-field border border-accent-deep bg-card p-4">
     <p className="text-detail">{copy.ownerAgentsLeaveBeforeCopy}</p>
     <div className="flex flex-wrap gap-3">
      <button type="button" onClick={copyAddress} className="inline-flex min-h-tap items-center rounded-field bg-text px-4 font-semibold text-surface">{copy.ownerAgentsCopyAddress}</button>
      <button type="button" disabled={revokePending} onClick={revokeBeforeLeaving} className="inline-flex min-h-tap items-center rounded-field border border-accent-deep px-4 font-semibold text-accent-deep disabled:opacity-50">{copy.ownerAgentsRevokeDone}</button>
     </div>
    </div>}
   </div>
  </div>}
  {revokeTarget&&<div role="dialog" aria-modal="true" aria-label={fill(copy.ownerAgentsRevokeTitle,{name:revokeTarget.name})} className="fixed inset-0 z-50 flex items-center justify-center bg-scrim-32 p-4">
   <div className="max-h-[calc(100dvh-2rem)] w-full max-w-md space-y-4 overflow-y-auto rounded-2xl bg-surface p-6">
    <h2 className="text-sheet-title">{fill(copy.ownerAgentsRevokeTitle,{name:revokeTarget.name})}</h2>
    <p className="text-detail">{copy.ownerAgentsRevokeExplanation}</p>
    {revokeError&&<p role="alert" className="text-detail text-accent-deep">{revokeError}</p>}
    <div className="flex gap-3">
     <button type="button" disabled={revokePending} onClick={confirmRevoke} className="inline-flex min-h-tap flex-1 items-center justify-center rounded-field border border-accent-deep px-4 font-semibold text-accent-deep disabled:opacity-50">{copy.ownerAgentsRevokeConnection}</button>
     <button type="button" disabled={revokePending} onClick={()=>setRevokeTarget(null)} className="inline-flex min-h-tap items-center rounded-field border border-line px-4 font-semibold">{copy.ownerAgentsCancel}</button>
    </div>
   </div>
  </div>}
  {toast&&<div role="status" className="fixed inset-x-6 bottom-6 z-50 mx-auto flex min-h-tap max-w-md items-center justify-center rounded-field bg-text px-4 text-surface">{copy.ownerAgentsConnectionRevoked}</div>}
 </section>;
}
