'use client';
import UndoToast from '@/components/UndoToast';
import {ActionButton} from '@/components/ui/ActionButton';
import {useRef,useState,useSyncExternalStore} from 'react';
import {useLocale,useTranslations} from 'next-intl';
import Link from 'next/link';
import Avatar from '@/components/Avatar';
import {abortSignals} from '@/lib/cancellation';
import {followNameKey} from '@/lib/social/follow-name';
import {followResult,followedCount,type OnboardingPerson} from '@/lib/social/follow-onboarding';
import {sharedReturnTo,withReturnNotice} from '@/lib/auth/shared-return';
import {useDeviceTimeZone} from '@/components/LocalTime';
import {relativeMealDays} from '@/lib/social/follow-relative';
import {fetchAs} from '@/lib/auth/fetch-as';
import {useDrawnFor} from '@/lib/auth/use-drawn-for';
const subscribe=(listener:()=>void)=>{window.addEventListener('focus',listener);document.addEventListener('visibilitychange',listener);return()=>{window.removeEventListener('focus',listener);document.removeEventListener('visibilitychange',listener);};};
function LastMealReason({value}:{value:string}){const t=useTranslations('social'),locale=useLocale(),zone=useDeviceTimeZone(),days=useSyncExternalStore(subscribe,()=>relativeMealDays(value,Date.now(),zone,locale),()=>null);return <time dateTime={value}>{days===null?'—':days===0?t('lastMealToday'):days===1?t('lastMealYesterday'):t('lastMealDays',{days})}</time>;}

export default function FollowPeople({people,destination}:{people:OnboardingPerson[];destination:string}){
 const t=useTranslations('social'),[states,setStates]=useState<Record<string,'accepted'|'pending'|null>>({}),[busy,setBusy]=useState<string|null>(null),[error,setError]=useState(false),inflight=useRef(false); const drawnFor=useDrawnFor();
 const done=withReturnNotice(sharedReturnTo(destination)??'/')??'/',count=followedCount(states);
 async function follow(handle:string){if(inflight.current||states[handle])return;inflight.current=true;setBusy(handle);setError(false);const budget=abortSignals.scope([],5000);try{const response=await fetchAs(drawnFor.current,'/api/social/follow',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'request',handle}),signal:budget.signal});if(!response.ok)throw Error('Follow failed');const result=followResult((await response.json()).result);setStates(old=>({...old,[handle]:result}));}catch{setError(true);}finally{budget.dispose();inflight.current=false;setBusy(null);}}
 return <main className="mx-auto flex min-h-dvh w-full max-w-phone flex-col px-screen-x pb-6 desktop:max-w-[640px]"><header className="flex min-h-top-safe justify-end"><Link href={done} className="flex min-h-tap items-center text-[14px] font-semibold">{t('followSkip')}</Link></header><h1 className="mt-4 text-[24px] font-semibold">{t(!people.length?'suggestionsEmptyTitle':people.length===2?'followTwoTitle':'followFewTitle')}</h1><p className="mb-6 mt-2 text-[14px] leading-[1.5] text-muted">{t(people.length?'followFewBody':'suggestionsEmptyBody')}</p><ul className="flex flex-col gap-5">{people.map(person=><li key={person.handle} className="flex min-h-tap items-center gap-3"><Avatar handle={person.handle} publicUrl={person.avatar_url} sizePx={48}/><div className="min-w-0 flex-1"><p className="truncate text-[15px] font-semibold" data-i18n-stored="handle">@{person.handle}</p><p className="text-[12px] text-muted">{person.shared_link?t('sharedTheLink'):person.last_eaten_at?<LastMealReason value={person.last_eaten_at}/>:null}</p></div><ActionButton variant="plain" pending={busy===person.handle} disabled={Boolean(states[person.handle])||(busy!==null&&busy!==person.handle)}
    aria-label={t(followNameKey(states[person.handle]),{handle:person.handle})}
    done={Boolean(states[person.handle])} doneLabel={t(states[person.handle]==='accepted'?'following':'requested')}
    busyLabel={t('loading')} onClick={()=>void follow(person.handle)} className={'min-h-11 shrink-0 border px-5 text-[13px] font-semibold '+(states[person.handle]?'border-line bg-white':'border-transparent bg-text text-surface active:bg-[#3B3935]')}>{t('actions.request')}</ActionButton></li>)}</ul>{error&&<UndoToast role="alert" placement="social" text={t('followFailed')} ms={6000}/>}{people.length>0&&people.length!==2&&<Link href={done} data-followed-count={count} className="mt-auto flex min-h-[52px] items-center justify-center rounded-field bg-text font-semibold text-surface">{count?t('followDoneCount',{count}):t('followDone')}</Link>}</main>;
}
