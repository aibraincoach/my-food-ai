'use client';

import {useEffect,useMemo,useState} from 'react';
import {useLocale,useTranslations} from 'next-intl';
import {abortSignals} from '@/lib/cancellation';
import type {MealStatistics as Numbers} from '@/lib/social/meal-statistics';

const allMetrics=['views','link_opens','likes','comments','new_followers'] as const;
const mealMetrics=['views','link_opens'] as const;
type Period='week'|'all';
type Read={key:string;numbers:Numbers|null};

export default function MealStatistics({postId,privateMeal=false}:{postId?:string;privateMeal?:boolean}){
 const t=useTranslations('statistics'),feed=useTranslations('feed'),locale=useLocale();
 const [period,setPeriod]=useState<Period>(postId?'all':'week');
 const [retry,setRetry]=useState(0),[read,setRead]=useState<Read|null>(null);
 const key=(postId??'profile')+':'+period+':'+retry;
 const active=read?.key===key?read:null;
 const numbers=active?.numbers;
 const format=useMemo(
  ()=>new Intl.NumberFormat(locale,{notation:locale.startsWith('ja')?'compact':'standard',maximumFractionDigits:1}),
  [locale],
 );
 useEffect(()=>{
  const lifetime=new AbortController();
  const budget=abortSignals.scope([lifetime.signal],8000);
  const params=new URLSearchParams({period,...(postId?{post:postId}:{})});
  void fetch('/api/social/statistics?'+params,{signal:budget.signal,cache:'no-store'})
   .then(async response=>{
    if(!response.ok)throw Error();
    const numbers:Numbers=await response.json();
    if(!lifetime.signal.aborted)setRead({key,numbers});
   })
   .catch(()=>{if(!lifetime.signal.aborted)setRead({key,numbers:null});})
   .finally(budget.dispose);
  return ()=>lifetime.abort();
 },[key,period,postId]);

 const metrics=postId?mealMetrics:allMetrics;
 const isEmpty=numbers&&metrics.every(metric=>numbers[metric]===0);
 return <section aria-label={t(postId?'thisMeal':'yourNumbers')} aria-busy={!active}
  className="mx-screen-x my-3 space-y-3 rounded-[16px] border border-hairline bg-surface p-4">
  <h2 className={postId?'text-[17px] font-semibold':'text-[15px] font-semibold'}>{t(postId?'thisMeal':'yourNumbers')}</h2>
  {!postId&&<div className="flex gap-0.5 rounded-[13px] bg-field p-[3px]">
   {(['week','all'] as const).map(value=><button key={value} type="button" aria-pressed={period===value}
    onClick={()=>setPeriod(value)} className={'min-h-tap flex-1 rounded-[10px] px-3 text-[14px] font-semibold '+(period===value?'bg-surface shadow-sm':'text-muted')}>
    {t(value==='week'?'thisWeek':'allTime')}
   </button>)}
  </div>}
  {!active?<div role="status" className={'grid gap-3 '+(postId?'grid-cols-2':'grid-cols-3')}>
   {metrics.map(metric=><div key={metric} aria-hidden="true" className="h-[84px] rounded-[14px] bg-field"/>)}
   <span className="sr-only">{feed('loadingPage')}</span>
  </div>:!numbers?<div className="flex flex-wrap items-center gap-3">
   <p role="alert" className="text-detail">{t('loadFailed')}</p>
   <button type="button" className="min-h-tap rounded-field border border-line px-4 text-detail" onClick={()=>setRetry(value=>value+1)}>{feed('tryAgain')}</button>
  </div>:isEmpty?<div className="rounded-[12px] bg-field p-3">
   <p className="text-detail font-semibold">{t(postId?'noViews':'nothingYet')}</p>
   <p className="phrases text-balance text-meta text-muted">{t(privateMeal?'privateMeal':postId?'shareThisMeal':'shareForViews')}</p>
  </div>:<dl className={'grid gap-3 '+(postId?'grid-cols-2':'grid-cols-3')}>
   {metrics.map(metric=>{
    const count=format.format(numbers[metric]);
    return <div key={metric} className="flex min-h-[84px] min-w-0 flex-col justify-between gap-1.5 rounded-[14px] bg-field p-3">
     <dt className="text-[12px] leading-[1.3] text-muted">{t(metric)}</dt>
     <dd className={'leading-tight font-light tracking-tight tabular-nums '+(count.length>=6?'text-[20px]':'text-[28px]')}>{count}</dd>
    </div>;
   })}
  </dl>}
  {postId?<div className="phrases space-y-1 text-balance text-meta text-muted">
   <p>{t('viewDefinition')}</p><p>{t('linkDefinition')}</p>
  </div>:<p className="text-meta text-muted">{t('ownerOnly')}</p>}
 </section>;
}
