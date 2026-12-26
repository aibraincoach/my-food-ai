'use client';
import {spoken} from '@/i18n/phrases';
import {useEffect,useId,useRef,useState,useSyncExternalStore,type ReactNode} from 'react';
import Link from 'next/link';
import {useRouter} from 'next/navigation';
import {useLocale,useTranslations} from 'next-intl';
import Avatar from '@/components/Avatar';
import UndoToast from '@/components/UndoToast';
import {Icon} from '@/components/ui/Icon';
import {FollowTime} from './FollowTime';
import {formatDate} from '@/i18n/format';
import type {Locale} from '@/i18n/locales';
import {declinedNow} from '@/lib/social/declined-now';
import {fetchAs} from '@/lib/auth/fetch-as';
import {delayAction} from '@/lib/posts/delayed-action';
import {isApproveAnswer} from '@/lib/social/visibility';
import {approvedOutcome,followOffer,type FollowNews,type FollowOutcome} from '@/lib/social/follow-news';

export const followPrimary='flex h-12 items-center justify-center gap-2 rounded-[24px] bg-text px-3 text-[15px] font-semibold text-surface disabled:opacity-45',followSecondary='flex h-12 items-center justify-center rounded-[24px] border border-line bg-white px-3 text-[15px] font-semibold text-text disabled:opacity-45';
/** The handle inside a sentence. */
export const boldHandle=(chunks:ReactNode)=><b className="font-bold">{chunks}</b>;
/** No last line with a single character on it. */
const evenLines='phrases text-pretty';
/** `viewer` is the person the page was drawn for: if someone else has signed in since, nothing is written. 'not_waiting': there was nothing left to answer; who ended it isn't known. */
export async function sendFollow(viewer:string,body:{action:string;handle:string;follow_back?:string|null},keepalive=false):Promise<unknown>{
 const response=await fetchAs(viewer,'/api/social/follow',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),keepalive});
 if(response.status===404)return 'not_waiting';
 if(!response.ok)throw Error('Follow failed');
 return (await response.json()).result;
}

/** Only one decline can be undone at a time: the next one, or leaving the page, sends the one before. */
let undoable:ReturnType<typeof delayAction>|null=null;
/** A waiting follow request (Round 111): the large card on Home, or a row in Notifications. Answers stay on screen until the page is left. */
export default function FollowRequest({request,viewer,large=false,withdrawn=false,onAnswered}:{request:FollowNews;viewer:string;large?:boolean;withdrawn?:boolean;onAnswered?:()=>void}){
 const t=useTranslations('follow'),locale=useLocale() as Locale,router=useRouter(),explains=useId();
 const ready=useSyncExternalStore(()=>()=>{},()=>true,()=>false);
 const {handle}=request,profile='/people/'+encodeURIComponent(handle),name='@'+handle;
 const [offer]=useState(()=>followOffer(request)),[back,setBack]=useState(offer==='at_once');
 const [phase,setPhase]=useState<'ask'|'sending'|'failed'|'kept'>('ask'),[done,setDone]=useState<FollowOutcome|null>(()=>withdrawn?{now:'gone',offer:'none'}:null),[later,setLater]=useState<'idle'|'busy'|'failed'>('idle'),[toast,setToast]=useState<'undo'|'restored'|null>(null);
 const busy=useRef(false),declining=useRef<ReturnType<typeof delayAction>|null>(null),result=useRef<HTMLParagraphElement>(null);
 // The button that was pressed is gone, so the result takes the focus.
 useEffect(()=>{if(done)result.current?.focus({preventScroll:true});},[done]);
 // Leaving the page takes the Undo away, so the decline is sent then.
 useEffect(()=>()=>declining.current?.flush(),[]);
 const approve=async()=>{
  if(busy.current)return;busy.current=true;setPhase('sending');
  try{const answer=await sendFollow(viewer,{action:'approve',handle,follow_back:back&&offer!=='none'?offer:null});if(!isApproveAnswer(answer))throw Error('Unknown answer');setDone(approvedOutcome(answer,offer));setPhase('ask');onAnswered?.();router.refresh();}
  catch{setPhase('failed');}finally{busy.current=false;}
 };
 const decline=()=>{
  if(busy.current)return;busy.current=true;setDone({now:'declined',offer:'none'});setToast('undo');declinedNow.add(viewer,handle);onAnswered?.();
  undoable?.flush();
  const mine=delayAction(5000,async keepalive=>{
   declining.current=null;if(undoable===mine)undoable=null;setToast(null);busy.current=false;
   try{if(await sendFollow(viewer,{action:'decline',handle},Boolean(keepalive))==='not_waiting')setDone({now:'not_waiting',offer:'none'});declinedNow.sent(viewer,handle);router.refresh();}catch{declinedNow.remove(viewer,handle);setDone(null);setPhase('kept');}
  },{flushOnHidden:true});
  declining.current=undoable=mine;
 };
 const followBack=async()=>{
  if(busy.current)return;busy.current=true;setLater('busy');
  try{setDone(await sendFollow(viewer,{action:'follow_back',handle})==='accepted'?{now:'mutual',offer:'none'}:{now:'only',offer:'request'});setLater('idle');router.refresh();}
  catch{setLater('failed');}finally{busy.current=false;}
 };
 // Once the decline is sent, nothing can bring the request back, so it is never shown as restored.
 const restore=()=>{if(!declining.current)return;declining.current.undo();if(undoable===declining.current)undoable=null;declining.current=null;busy.current=false;declinedNow.remove(viewer,handle);setDone(null);setPhase('ask');setToast('restored');};
 const undoToast=toast&&<UndoToast key={toast} placement="follow" text={t(toast==='undo'?'declinedName':'restored',{handle})} ms={toast==='undo'?5000:3000} onUndo={toast==='undo'?restore:undefined}/>;
 const frame=(content:ReactNode,label:string)=><section aria-label={spoken(label)} data-follow-request={done?.now??phase} className={large?'flex flex-col gap-3 rounded-[20px] bg-white p-4 shadow-[0_0_0_1px_#E3E0DA,0_6px_20px_rgba(26,25,23,.08)]':'flex flex-col gap-2.5 rounded-[16px] p-3.5 '+(done?'':'bg-[#F3F1EC]')}>{content}{undoToast}</section>;

 if(done){
  const asks=done.offer==='request',title=done.now==='mutual'?t('mutual'):done.now==='gone'?t('gone',{handle}):done.now==='not_waiting'?t('notWaiting'):done.now==='declined'?(locale==='ja'?t('declinedName',{handle}):t('declined')):done.now==='only'?t(asks?'approvedNoRequest':'followsYou',{handle}):t('approvedTitle',{handle});
  const detail=done.now==='mutual'?t('mutualBody',{handle}):done.now==='known'?t('alreadyFollowing',{handle}):done.now==='requested'?t('requestedBody'):done.now==='gone'?t('goneBody'):done.now==='declined'?t('declinedBody'):done.now==='only'?t(asks?'askFromProfile':'notFollowedBack'):null;
  if(!large&&(done.now==='gone'||done.now==='not_waiting'||done.now==='declined'))return frame(<div className="flex items-start gap-3"><Avatar handle={handle} publicUrl={request.avatar_url} sizePx={48}/><div className="min-w-0 flex-1 phrases"><p ref={result} tabIndex={-1} role="status" className={"text-[15px] leading-[1.4] outline-none "+evenLines}>{t(done.now==='gone'?'newsWithdrawn':done.now==='declined'?'newsDeclined':'newsNotWaiting',{handle})}</p>{detail&&<p className={"text-[13px] leading-[1.45] text-muted "+evenLines}>{detail}</p>}</div><FollowTime value={request.happened_at}/></div>,title);
  const checked=['mutual','known','requested'].includes(done.now),view=<Link href={profile} className={followSecondary+' w-full'}>{t('viewProfile')}</Link>;
  return frame(<>
   <div className="flex items-center gap-3"><Avatar handle={handle} publicUrl={request.avatar_url} sizePx={48}/><div className="min-w-0 flex-1">
    <p ref={result} tabIndex={-1} role="status" className="flex items-center gap-1.5 text-[16px] font-bold outline-none"><span className="min-w-0 phrases">{title}</span>{checked&&<Icon name="check" size={18}/>}</p>
    {detail&&<p className={"mt-0.5 text-[13px] leading-[1.45] text-muted "+evenLines}>{detail}</p>}</div></div>
   {later==='failed'&&<p role="alert" className="text-[13px] text-muted">{t('followFailed')}</p>}
   {done.now==='only'&&done.offer==='at_once'?<div className="flex flex-col gap-2"><button type="button" disabled={later==='busy'} onClick={()=>void followBack()} className={followPrimary+' w-full'}>{t('followBackNow')}</button>{view}</div>
    :done.now==='requested'?<div className="flex flex-col gap-2"><button type="button" disabled className={followSecondary+' w-full'}>{t('requested')}</button>{view}</div>
    :!['gone','not_waiting','declined'].includes(done.now)&&<div className="flex">{view}</div>}
  </>,title);
 }

 const sending=phase==='sending',off=!ready||sending,line=<p className={large?'text-[16px] leading-[1.4] phrases':'min-w-0 flex-1 text-[15px] leading-[1.4] phrases'}><Link href={profile} data-i18n-stored="handle">{t.rich('wantsToFollow',{handle,b:boldHandle})}</Link></p>;
 const about=[request.meals===null?null:t('mealCount',{count:request.meals}),request.joined?t('joined',{month:formatDate(locale,new Date(request.joined+'-01T00:00:00Z'),'UTC',{year:'numeric',month:locale==='ja'?'long':'short'})}):null].filter(Boolean).join(' · ');
 return frame(<>
  {large?<>
   <p className="flex items-center gap-2 text-[12px] font-bold tracking-[.2px] [&:lang(ja)]:tracking-normal"><span aria-hidden="true" className="size-2 rounded-circle bg-accent"/>{t('label')}</p>
   <div className="flex items-center gap-3.5"><Link href={profile} tabIndex={-1} aria-hidden="true"><Avatar handle={handle} publicUrl={request.avatar_url} sizePx={64}/></Link><div className="min-w-0 flex-1"><Link href={profile} data-i18n-stored="handle" className="block truncate text-[18px] font-bold">{name}</Link>{request.display_name&&<p data-i18n-stored="name" className="truncate text-[14px] text-[#4A4741]">{request.display_name}</p>}{about&&<p className="text-[13px] text-muted">{about}</p>}</div></div>
   {line}
  </>:<div className="flex items-start gap-3"><Link href={profile} tabIndex={-1} aria-hidden="true"><Avatar handle={handle} publicUrl={request.avatar_url} sizePx={48}/></Link>{line}<FollowTime value={request.happened_at}/></div>}
  {offer==='none'?<p className="flex min-h-12 items-center gap-2.5 border-y border-hairline text-[14px]"><Icon name="check" size={20}/><span className="min-w-0 phrases">{t('alreadyFollow',{handle})}</span></p>
   :<div className={'flex min-h-14 items-center gap-3 border-y border-hairline py-1.5 '+(sending?'opacity-45':'')}><div className="min-w-0 flex-1"><p className="text-[15px] font-semibold">{t(offer==='request'?'askSwitch':'backSwitch')}</p>{(large||offer==='request')&&<p id={explains} className="phrases text-[12px] leading-[1.45] text-muted">{t(offer==='request'?'askExplains':'backExplains')}</p>}</div>
    <button type="button" role="switch" aria-checked={back} aria-label={t(offer==='request'?'askSwitch':'backSwitch')} aria-describedby={large||offer==='request'?explains:undefined} disabled={off} onClick={()=>setBack(value=>!value)} className="flex h-tap shrink-0 items-center"><span className={'relative h-8 w-[52px] rounded-[16px] '+(back?'bg-text':'bg-[#D9D5CC]')}><span className="absolute top-[3px] size-[26px] rounded-circle bg-white" style={{left:back?23:3}}/></span></button></div>}
  {(phase==='failed'||phase==='kept')&&<div role="alert" className="flex items-center gap-2.5 rounded-[12px] bg-[oklch(0.97_0.025_25)] px-3.5 py-2.5 text-[13px] leading-[1.45]"><span aria-hidden="true" className="flex size-[18px] shrink-0 items-center justify-center rounded-circle bg-[var(--color-accent-deep)] text-[11px] font-bold text-white before:content-['!']"/><span className="phrases min-w-0 flex-1">{t(phase==='kept'?'declineFailed':'failed')}</span><button type="button" className="h-11 shrink-0 font-bold underline" onClick={()=>{if(phase==='kept')decline();else void approve();}}>{t('tryAgain')}</button></div>}
  <div className="flex flex-col gap-2">
   <button type="button" disabled={off} aria-busy={sending||undefined} onClick={()=>void approve()} className={followPrimary+' w-full'+(sending?' disabled:opacity-100':'')}>{sending&&<span aria-hidden="true" className="size-3.5 animate-spin rounded-circle border-2 border-line border-t-text motion-reduce:animate-none"/>}{t(sending?'approving':!back||offer==='none'?'approve':offer==='request'?'approveAsk':'approveBack')}</button>
   <button type="button" disabled={off} aria-label={t('declineName',{handle})} onClick={decline} className={followSecondary+' w-full'}>{t('decline')}</button>
  </div>
 </>,t.markup('wantsToFollow',{handle,b:chunks=>chunks}));
}
