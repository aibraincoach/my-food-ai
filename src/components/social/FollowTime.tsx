'use client';
import {useSyncExternalStore} from 'react';
import {useTranslations} from 'next-intl';
import {LocalTime} from '@/components/LocalTime';
const minute=60000,listeners=new Set<()=>void>();let timer:ReturnType<typeof setInterval>|undefined;
const tick=(listener:()=>void)=>{listeners.add(listener);timer??=setInterval(()=>listeners.forEach(one=>one()),minute);return()=>{listeners.delete(listener);if(!listeners.size){clearInterval(timer);timer=undefined;}};};
/** "2 min" in the first hour, the clock time after it. The server knows neither the device's clock nor its zone. */
export function FollowTime({value}:{value:string}){
 const t=useTranslations('follow'),minutes=useSyncExternalStore(tick,()=>Math.max(0,Math.floor((Date.now()-Date.parse(value))/minute)),()=>null);
 return <span className="shrink-0 text-right text-[12px] text-muted">{minutes!==null&&minutes<60?<time dateTime={value}>{t('minutes',{count:Math.max(1,minutes)})}</time>:<LocalTime value={value}/>}</span>;
}
