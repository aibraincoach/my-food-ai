'use client';
import {useEffect,useState} from 'react';
import {useLocale,useTranslations} from 'next-intl';
import {Shimmer} from '@/components/ui/Shimmer';
import {currentTraffic} from '@/components/QueueTicker';
import PostWaitingStatus from '@/components/PostWaitingStatus';
import type {Locale} from '@/i18n/locales';
import {formatEnergy} from '@/i18n/format';
import {tokens} from '@/lib/theme/tokens';
import {displayAppName} from '@/lib/nutrition/app-name';
import {readPendingItems} from '@/lib/pipeline/pending-items';

export function useQueueTraffic():string{
  const [traffic,setTraffic]=useState(currentTraffic);
  useEffect(()=>{
    const receive=(event:Event)=>setTraffic((event as CustomEvent<{traffic:string}>).detail.traffic);
    window.addEventListener('queue-traffic',receive);
    return ()=>window.removeEventListener('queue-traffic',receive);
  },[]);
  return traffic;
}
/** My meal that has no numbers yet: the same block on Home and on the meal's own page. */
export default function MealWaiting({failReason,pendingItems}:{failReason?:string|null;pendingItems?:unknown}){
  const t=useTranslations('post'),tn=useTranslations('nutrition'),locale=useLocale() as Locale,traffic=useQueueTraffic();
  const pending=readPendingItems(pendingItems);
  return <div data-meal-waiting className="flex flex-col gap-2" role="status" aria-label={t('processingLabel')}>
    {pending.length?pending.map((item,index)=><div key={`${item.name}-${index}`} className="flex items-center justify-between gap-3"><span className="text-[15px]">{displayAppName(item.appName,item.name,tn)}</span>{item.kcal===null?<Shimmer width={44}/>:<span className="text-[13px] text-muted">{formatEnergy(locale,item.kcal)} kcal</span>}</div>):<><Shimmer width={tokens.spacing.tap*5}/><Shimmer width={tokens.spacing['table-row']*10}/></>}
    <PostWaitingStatus failReason={failReason} traffic={traffic}/>
  </div>;
}
