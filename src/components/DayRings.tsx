'use client';
import {useLocale,useTranslations} from 'next-intl';
import {formatDate,formatNumber,formatEnergy} from '@/i18n/format';
import type {Locale} from '@/i18n/locales';
import {useCallback,useEffect,useRef,useState} from 'react';
import Link from 'next/link';
import {useRouter} from 'next/navigation';
import {shiftDay,withZone,type FeedDayTotal,type MonthDay} from '@/lib/posts/days';
import {dayWaitCause} from '@/lib/posts/fdc-wait';
import {bubbleLinkClass} from '@/lib/posts/bubble';
import {Icon} from '@/components/ui/Icon';
// Design 7c/7d: Today first, older days to the right; the row scrolls back in
// time one ring at a time and never moves the feed. The first 30 days are
// drawn at once; 30 more load within five rings of the end, ending at the
// first post. The server supplies the first six totals; older rings read the
// month summaries only after the row is first scrolled.
const FIRST_LOAD=30,LOAD_MORE=30,NEAR_END=5,RING_STEP=72;
const NOTICE_MARK='!';
function daysBetween(from:string,to:string){return Math.round((Date.parse(`${to}T12:00:00Z`)-Date.parse(`${from}T12:00:00Z`))/86_400_000);}
export default function DayRings({days,totals,today,zone,zoneKnown,ownerId,earliest=null,pending=false}:{pending?:boolean;ownerId?:string|null;days:{date:string}[];totals:FeedDayTotal[];today:string;zone:string;zoneKnown:boolean;earliest?:string|null}) {
 const t=useTranslations('feed'),tn=useTranslations('nutrition'),locale=useLocale() as Locale;
 const router=useRouter();
 const [snapshot,setSnapshot]=useState({seed:totals,days:totals,ready:!pending});
 const [count,setCount]=useState(FIRST_LOAD);
 const [touched,setTouched]=useState(false);
 // Months are read for one time zone; another zone starts again from nothing.
 const [read,setRead]=useState<{zone:string;days:Record<string,MonthDay>}>({zone,days:{}});
 const loaded=read.zone===zone?read.days:{};
 const months=useRef({zone,asked:new Set<string>()});
 const row=useRef<HTMLElement>(null);
 const currentTotals=snapshot.seed===totals?snapshot.days:totals;
 const waiting=pending&&!snapshot.ready;
 // The row always holds the first 30 days; past them it ends at the first post.
 const span=earliest?Math.max(FIRST_LOAD,daysBetween(earliest,today)+1):Number.MAX_SAFE_INTEGER;
 const limit=Math.min(count,span);
 const totalFor=(day:string)=>{
  const month=loaded[day];
  return currentTotals.find(entry=>entry.day===day)??(month?{day,kcal:month.kcal,ready:month.ready,pending:month.pending,cause:month.cause??null,missing:month.missing,...(month.trace?{trace:month.trace}:{}),...(month.traceOnly?{traceOnly:month.traceOnly}:{})}:undefined);
 };
 useEffect(()=>{
  const receive=(event:Event)=>{const detail=(event as CustomEvent<{userId:string;days:FeedDayTotal[];fresh?:boolean}>).detail;
   if(ownerId&&detail?.userId===ownerId&&Array.isArray(detail.days)&&detail.fresh!==false)setSnapshot({seed:totals,days:detail.days,ready:true});
  };
  window.addEventListener('feed-day-totals',receive);
  window.dispatchEvent(new CustomEvent('feed-day-totals-request'));
  return()=>window.removeEventListener('feed-day-totals',receive);
 },[ownerId,totals]);
 useEffect(()=>{if(pending&&!zoneKnown)return;const local=Intl.DateTimeFormat().resolvedOptions().timeZone;if(local&&local!==zone){document.cookie=`time-zone=${encodeURIComponent(local)}; Path=/; SameSite=Lax; Max-Age=31536000`;router.refresh();}},[router,zone,pending,zoneKnown]);
 // Home tapped while on Home returns the row to Today (7d).
 useEffect(()=>{const reset=()=>row.current?.scrollTo({left:0,behavior:'smooth'});window.addEventListener('home-reset',reset);return()=>window.removeEventListener('home-reset',reset);},[]);
 const loadMonth=useCallback(async(month:string)=>{
  if(months.current.zone!==zone)months.current={zone,asked:new Set()};
  const {asked}=months.current;if(asked.has(month))return;asked.add(month);
  try{const response=await fetch(`/api/days?month=${month}${zoneKnown?`&tz=${encodeURIComponent(zone)}`:''}`,{credentials:'same-origin'});if(!response.ok)throw new Error('month');const summary=await response.json() as {days:MonthDay[]};if(months.current.asked!==asked)return;setRead(previous=>{const days={...(previous.zone===zone?previous.days:{})};for(const day of summary.days)days[day.day]=day;return{zone,days};});}
  catch{asked.delete(month);}
 },[zone,zoneKnown]);
 useEffect(()=>{
  if(!touched||!ownerId)return;
  const first=shiftDay(today,-(limit-1));const wanted=new Set<string>();
  for(let month=first.slice(0,7);month<=today.slice(0,7);month=shiftDay(`${month}-28`,7).slice(0,7))wanted.add(month);
  // loadMonth changes React state only after awaiting the network response.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  for(const month of wanted)void loadMonth(month);
 },[touched,ownerId,limit,today,loadMonth]);
 const onScroll=()=>{const element=row.current;if(!element)return;if(!touched)setTouched(true);if(element.scrollLeft+element.clientWidth>=element.scrollWidth-NEAR_END*RING_STEP&&limit<span)setCount(value=>Math.min(value+LOAD_MORE,span));};
 const todayAction=()=>window.dispatchEvent(new CustomEvent('open-entry',{detail:{entry:'camera'}}));
 // #1920 (Round 107 §4): one note under the row while a shown day waits on the database.
 const shownDays=Array.from({length:limit},(_,index)=>shiftDay(today,-index));
 const noteCause=dayWaitCause(shownDays.map(day=>totalFor(day)?.cause));
 return <><nav ref={row} aria-label={t('daysLabel')} onScroll={onScroll} onPointerDown={()=>{if(!touched)setTouched(true);}} className="desktop:hidden flex gap-[10px] overflow-x-auto snap-x snap-mandatory scroll-pl-inset overscroll-x-contain px-inset pt-[2px] pb-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
  {shownDays.map((day,index)=>{
   const month=loaded[day];
   const total=totalFor(day);
   const pendingCount=total?.pending??0;
   const allWaiting=!total?.ready&&pendingCount>0;
   const mixedWaiting=!!total?.ready&&pendingCount>0;
   const hasDay=total?(total.ready||pendingCount>0):month?month.posts>0||month.pending>0:days.some(entry=>entry.date===day);
   const label=waiting?(index===0?t('today'):'—'):index===0?t('today'):t('ringDate',{weekday:formatDate(locale,new Date(`${day}T12:00:00Z`),'UTC',{weekday:'short'}),day:formatNumber(locale,Number(day.slice(-2)))});
   const shownKcal=total?.ready&&total.kcal!==null?(total.traceOnly?tn('trace'):formatEnergy(locale,total.kcal)):'';
   const mark=allWaiting?'···':mixedWaiting?(shownKcal?shownKcal+'+':'+'):shownKcal;
   const content=<><span className={`relative flex size-[56px] items-center justify-center rounded-circle border-2 p-[3px] ${index===0||hasDay?'border-text':'border-ring'} ${allWaiting?'border-dashed':''}`}>
    <span className={`flex size-full items-center justify-center rounded-circle text-meta font-medium tabular-nums ${index===0||hasDay?'bg-card':''}`}>{mark}</span>
    {pendingCount>0&&<span className="absolute -right-[3px] -top-[3px] flex size-[18px] items-center justify-center rounded-circle border-2 border-surface bg-text text-surface"><Icon name="clock" size={11} strokeWidth={3}/></span>}
    {index===0&&<span className="absolute -right-[3px] -bottom-[3px] flex size-[22px] items-center justify-center rounded-circle border-2 border-surface bg-text text-surface"><Icon name="plus" size={12} strokeWidth={3}/></span>}
   </span><span className={`text-label ${index===0?'text-text':bubbleLinkClass(hasDay)}`}>{label}</span></>;
   const cause=total?.cause??null;
   const dayLabel=waiting?t('ringUpdatingLabel',{label})
    :!hasDay?t('ringEmptyLabel',{label})
    :allWaiting?(cause?t('ringWaitingDatabaseLabel',{label}):t('ringWaitingNotFinishedLabel',{label,count:pendingCount}))
    :mixedWaiting?(shownKcal?(cause?t('ringConsumedWithWaitingLabel',{label,amount:shownKcal,count:pendingCount}):t('ringConsumedWithWaitingNotFinishedLabel',{label,amount:shownKcal,count:pendingCount})):(cause?t('ringWaitingWithCountLabel',{label,count:pendingCount}):t('ringWaitingNotFinishedLabel',{label,count:pendingCount})))
    :total?.kcal==null?t('ringUnavailableLabel',{label})
    :t('ringConsumedLabel',{label,amount:total.traceOnly?tn('trace'):formatEnergy(locale,total.kcal)});
   const traceNote=total?.trace?.length&&!total.traceOnly?tn('includesTraceAmounts'):undefined;
   const className='flex w-[62px] shrink-0 snap-start flex-col items-center gap-[5px]';
   return index===0?<button key={day} type="button" aria-label={t('photographToday')} title={traceNote} onClick={todayAction} className={className}>{content}</button>:hasDay?<Link key={day} aria-label={traceNote?dayLabel+(locale==='ja'?'':' ')+traceNote:dayLabel} title={traceNote} href={withZone(`/days/${day}`,zone,zoneKnown)} className={className}>{content}</Link>:<span key={day} aria-label={traceNote?dayLabel+(locale==='ja'?'':' ')+traceNote:dayLabel} title={traceNote} className={className}>{content}</span>;
  })}
 </nav>
 {noteCause&&<p role="status" className="desktop:hidden flex items-start gap-1.5 px-inset pb-1 text-meta text-muted"><span aria-hidden="true" className="mt-[1px] flex size-[16px] shrink-0 items-center justify-center rounded-full border border-muted text-[11px] font-semibold leading-none">{NOTICE_MARK}</span><span>{noteCause==='down'?t('ringsOutageDown'):t('ringsOutageBusy')}</span></p>}
 </>;
}
