'use client';
import {toLocalInput} from '@/lib/posts/eaten-at';
import {deviceDay,deviceZone,wallInstant} from '@/lib/time/zone-rules';
import SavedNutritionThumbnail from './SavedNutritionThumbnail';
import {DisplayError} from '@/i18n/display-error';
import {useFailureMessages} from '@/i18n/failure-messages';
import {useLocale,useTranslations} from 'next-intl';
import type {Locale} from '@/i18n/locales';
import {formatDate} from '@/i18n/format';
import {CaptureFailureError,captureFailureText} from '@/lib/posts/capture-failure';
import {usePathname,useRouter} from 'next/navigation';
import {uploadManager} from '@/lib/posts/upload-manager';
import {savedItemsLine} from '@/lib/posts/saved-summary';
import {useRef,useState,useSyncExternalStore} from 'react';
import {Sheet} from './ui/Sheet';
import UndoToast from './UndoToast';
import {Button} from './ui/Button';
import type {SavedMeal} from '@/lib/posts/saved';
export type LogTarget={loading?:boolean;loadError?:string;id:string;name:string;saved:boolean;thumbnail?:string|null;items?:SavedMeal['items'];drinks?:SavedMeal['drinks'];firstPostAt?:string|null};
export default function LogAgainSheet({target,onClose}:{target:LogTarget|null;onClose:()=>void}){
 const tn=useTranslations('nutrition');
 const tf=useFailureMessages();
 const t=useTranslations('postMenu'),tp=useTranslations('post'),locale=useLocale() as Locale;
 const router=useRouter();const pathname=usePathname();
 const [copyError,setCopyError]=useState<{message:string;key:number}|null>(null);
 const [mode,setMode]=useState('now'); const [time,setTime]=useState('');const [date,setDate]=useState('');const [busy,setBusy]=useState(false);const [error,setError]=useState('');const lock=useRef(false);
 const mounted=useSyncExternalStore(()=>()=>{},()=>true,()=>false);
 const now=mounted?new Date():new Date(0); const current=formatDate(locale,now,Intl.DateTimeFormat().resolvedOptions().timeZone,{hour:'numeric',minute:'2-digit'});
 const chips:string[]=[]; const first=target?.firstPostAt&&Number.isFinite(Date.parse(target.firstPostAt))?new Date(target.firstPostAt):null;
 const minutes=(date:Date)=>{const [h,m]=toLocalInput(date).slice(11).split(':').map(Number);return h*60+Math.floor(m/30)*30;};
 const start=first?minutes(first):0;
 for(let m=start;m<=minutes(now);m+=30)chips.push(`${String(Math.floor(m/60)).padStart(2,'0')}:${String(m%60).padStart(2,'0')}`);
 const sent=useRef<LogTarget|null>(null);
 const close=()=>{if(!lock.current){setError('');setMode('now');setTime('');setDate('');onClose();}};
 async function post(){if(!target||target.loading||lock.current||sent.current===target)return;lock.current=true;setBusy(true);setError('');
 try{let when=new Date(); if(mode!=='now'){if(!time||mode==='day'&&!date)throw new DisplayError(t('chooseDateTime'));const instant=wallInstant(`${mode==='day'?date:deviceDay(when)}T${time.slice(0,5)}`,deviceZone());if(instant===null)throw new DisplayError(t('chooseDateTime'));when=new Date(instant);}
 sent.current=target;onClose();void uploadManager.postCopy({id:target.id,saved:target.saved,eatenAt:when.toISOString()},target.name).catch(reason=>setCopyError({message:reason instanceof CaptureFailureError ? captureFailureText(reason.failure,tf)! : reason instanceof DisplayError?reason.message:t('mealLogFailed'),key:Date.now()}));setMode('now');setTime('');setDate('');if(pathname!=='/')router.push('/');
 }catch(e){setError(e instanceof CaptureFailureError ? captureFailureText(e.failure,tf)! : e instanceof DisplayError?e.message:t('mealLogFailed'));}finally{lock.current=false;setBusy(false);}}
 return <><Sheet hideClose open={!!target} onClose={close} label={tp('eatAgain')} panelStyle={{overflow:'hidden'}}>
  <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain" data-log-again-content>
   <div className="flex h-11 shrink-0 items-center justify-between"><h2 className="text-sheet-head font-semibold">{tp('eatAgain')}</h2><button onClick={close} aria-label={t('closeEatAgain')} className="min-h-tap min-w-tap">×</button></div>
   <div className="flex shrink-0 items-center gap-3 border-b border-hairline pb-3">{target?.thumbnail?<img src={target.thumbnail} alt="" className="size-12 shrink-0 rounded-thumb object-cover"/>:target?.items?<SavedNutritionThumbnail items={target.items} drinks={target.drinks}/>:null}<div className="min-w-0"><p className="truncate text-body">{target?.name}</p><p className="line-clamp-2 text-meta text-muted">{target?.items?savedItemsLine(target.items,tn,locale,target.drinks):''}</p></div></div>
   <p className="shrink-0 text-meta text-muted">{t('when')}</p>
   <div className="flex shrink-0 flex-col gap-2">{[['now',t('now'),current],['today',t('earlierToday'),t('pickTime')],['day',t('anotherDay'),t('pickDateTime')]].map(([id,label,detail])=><button key={id} disabled={busy} onClick={()=>setMode(id)} className={`flex h-[52px] shrink-0 items-center justify-between rounded-field border px-4 text-body ${mode===id?'border-text bg-text text-surface':'border-line bg-white'}`}><span>{label}</span><span className={`text-detail ${mode===id?'text-faint':'text-muted'}`}>{detail}</span></button>)}</div>
   {mode==='today'?<div className="flex shrink-0 flex-col gap-2"><p className="text-meta text-muted">{t('earlierToday')}</p><div className="grid max-h-[86px] grid-cols-6 gap-[6px] overflow-y-auto overscroll-contain" aria-label={t('earlierTimes')}>{chips.map(t=><button key={t} disabled={busy} onClick={()=>setTime(t)} className={`h-10 rounded-tile text-detail tabular-nums ${time===t?'bg-text text-surface':'bg-field'}`}>{t}</button>)}</div></div>:null}
   {mode==='day'?<label className="flex shrink-0 items-center justify-between gap-3 text-meta text-muted">{t('anotherDay')}<input type="date" value={date} disabled={busy} onChange={e=>setDate(e.target.value)} className="h-10 min-w-0 rounded-field border border-line bg-white px-3 text-body"/></label>:null}
   {mode!=='now'?<label className="flex shrink-0 items-center justify-between gap-3 text-meta text-muted">{t('otherTime')}<input type="time" value={time} disabled={busy} onChange={e=>setTime(e.target.value)} className="h-10 w-[140px] rounded-field border border-line bg-white px-3 text-body"/></label>:null}
   {error?<p role="alert" className="text-detail">{error}</p>:null}
   {target?.loading&&<p role={target.loadError?"alert":"status"} className="text-meta text-muted">{target.loadError||t('loadingMeal')}</p>}
  </div>
  <Button className="shrink-0" disabled={busy||Boolean(target?.loading)} onClick={()=>void post()}>{busy?t('posting'):mode!=='now'&&time?t('postMealAt',{name:target?.name??t('meal'),time:formatDate(locale,new Date(`2000-01-01T${time}`),Intl.DateTimeFormat().resolvedOptions().timeZone,{hour:'numeric',minute:'2-digit'})}):t('postMeal',{name:target?.name??t('meal')})}</Button>
 </Sheet>{copyError&&<UndoToast key={copyError.key} text={copyError.message} ms={8000}/>}</>;
}
