'use client';
import {useState,useSyncExternalStore} from 'react';
import {useRouter} from 'next/navigation';
import {useTranslations} from 'next-intl';
import {Button} from '@/components/ui/Button';
import {Sheet} from '@/components/ui/Sheet';
import {Icon} from '@/components/ui/Icon';
import {type MealVisibility} from '@/lib/social/visibility';
import AudienceSheet,{AudienceIcon} from './AudienceSheet';
export type SocialConnection={handle:string;avatar_url:string|null;direction:'incoming'|'outgoing';status:'pending'|'accepted'};
const subscribeReady=()=>()=>{};
export default function SocialSettings({defaultVisibility,mealCount}:{defaultVisibility:MealVisibility;mealCount:number}){
 const ready=useSyncExternalStore(subscribeReady,()=>true,()=>false),t=useTranslations('social'),router=useRouter();
 const [current,setCurrent]=useState(defaultVisibility),[mode,setMode]=useState<'default'|'earlier'|'confirm'|null>(null),[choice,setChoice]=useState(defaultVisibility),[busy,setBusy]=useState(false),[error,setError]=useState(false);
 const [serverDefault,setServerDefault]=useState(defaultVisibility);
 if(serverDefault!==defaultVisibility){setServerDefault(defaultVisibility);setCurrent(defaultVisibility);}
 const save=async(value:MealVisibility,earlier:boolean)=>{setBusy(true);setError(false);try{const r=await fetch('/api/social/settings',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({setting:'default_visibility',value,apply_earlier:earlier})});if(!r.ok)throw Error();if(!earlier)setCurrent(value);setMode(null);router.refresh();}catch{setError(true);}finally{setBusy(false);}};
 return <><button type="button" disabled={!ready||busy} onClick={()=>{setChoice(current);setError(false);setMode('default');}} className="flex min-h-[60px] w-full items-center gap-3 border-b border-hairline px-screen-x py-2 text-left"><AudienceIcon level={current} size={22}/><span className="flex flex-1 flex-col gap-0.5"><span className="text-[15px] font-semibold">{t('defaultVisibility')}</span><span className="text-[13px] text-muted">{t(`levels.${current}`)}</span></span><Icon name="chevron-right" size={18} className="text-muted"/></button>
 <button type="button" disabled={!ready||busy||mealCount===0} onClick={()=>{setChoice(current);setError(false);setMode('earlier');}} className="flex min-h-[60px] w-full items-center gap-3 border-b border-hairline px-screen-x py-2 text-left"><Icon name="days" size={22}/><span className="flex flex-1 flex-col gap-0.5"><span className="text-[15px] font-semibold">{t('changeEarlier')}</span><span className="text-[13px] text-muted">{t('earlierCount',{count:mealCount})}</span></span><Icon name="chevron-right" size={18} className="text-muted"/></button>
 <AudienceSheet open={mode==='default'||mode==='earlier'} title={t(mode==='default'?'defaultVisibility':'earlierMeals')} description={t(mode==='default'?'defaultBody':'earlierBody',{count:mealCount})} value={choice} busy={busy} onClose={()=>setMode(null)} onSelect={value=>{setChoice(value);if(mode==='default')void save(value,false);}}>{error&&<p role="alert" className="py-2 text-detail text-muted">{t('saveFailed')}</p>}{mode==='earlier'&&<Button className="mt-3" disabled={busy} onClick={()=>setMode('confirm')}>{t('applyCount',{count:mealCount})}</Button>}</AudienceSheet>
 <Sheet open={mode==='confirm'} onClose={()=>{if(!busy)setMode(null);}} label={t('earlierConfirm',{count:mealCount,level:t(`levels.${choice}`)})} hideClose modal panelStyle={{paddingTop:12,paddingBottom:34}}><h2 className="text-sheet-head">{t('earlierConfirm',{count:mealCount,level:t(`levels.${choice}`)})}</h2><p className="text-detail">{t('earlierWarning')}</p>{error&&<p role="alert" className="text-detail text-muted">{t('saveFailed')}</p>}<Button disabled={busy} onClick={()=>void save(choice,true)}>{t('changeCount',{count:mealCount})}</Button><Button variant="secondary" disabled={busy} onClick={()=>setMode(null)}>{t('cancel')}</Button></Sheet></>;
}
