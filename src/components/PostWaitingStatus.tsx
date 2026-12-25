'use client';
import {useTranslations} from 'next-intl';
import {postWaitingView} from '@/lib/posts/post-waiting';

export default function PostWaitingStatus({failReason,traffic,again=false}:{failReason?:string|null;traffic:string;/** The meal had numbers already. */again?:boolean}) {
  const t=useTranslations('post');
  const view=postWaitingView(failReason);
  return <>
    {view.message&&<p className="text-detail text-muted">{t(view.message)}</p>}
    {view.workingOut&&<p className="text-detail text-muted">{t(again?'workingOutNew':'workingOutNutrition')}</p>}
    {view.traffic&&<p className="text-meta text-faint">{t('processingTraffic',{traffic:traffic==='low'?t('trafficLow'):traffic==='medium'?t('trafficMedium'):traffic==='high'?t('trafficHigh'):traffic})}</p>}
  </>;
}
