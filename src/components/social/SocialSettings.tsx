'use client';
import {useState,useSyncExternalStore} from 'react';
import {useRouter} from 'next/navigation';
import {useTranslations} from 'next-intl';
import {Button} from '@/components/ui/Button';
import {Sheet} from '@/components/ui/Sheet';
import {Icon} from '@/components/ui/Icon';
import {type MealVisibility} from '@/lib/social/visibility';
import AudienceSheet,{AudienceIcon} from './AudienceSheet';

export type SocialConnection={handle:string;avatar_url:string|null;direction:'incoming'|'outgoing';status:'pending'|'accepted';approved_at?:string|null;follow_back?:'at_once'|'request'|null};
const subscribeReady=()=>()=>{};
type GroupSettings={suggestions:boolean;notify:boolean};

function pushPermission():NotificationPermission|undefined{
 if(typeof Notification==='undefined')return undefined;
 return Notification.permission;
}

export default function SocialSettings({defaultVisibility,mealCount,groupSettings}:{defaultVisibility:MealVisibility;mealCount:number;groupSettings?:GroupSettings|null}){
 const ready=useSyncExternalStore(subscribeReady,()=>true,()=>false),t=useTranslations('social'),router=useRouter();
 const [current,setCurrent]=useState(defaultVisibility),[mode,setMode]=useState<'default'|'earlier'|'confirm'|null>(null),[choice,setChoice]=useState(defaultVisibility),[busy,setBusy]=useState(false),[error,setError]=useState(false);
 const [serverDefault,setServerDefault]=useState(defaultVisibility);
 const [groups,setGroups]=useState(groupSettings??null),[groupBusy,setGroupBusy]=useState(false),[groupError,setGroupError]=useState(false);
 const [serverGroups,setServerGroups]=useState(groupSettings??null);
 const pushPermFromClient=useSyncExternalStore(subscribeReady,()=>pushPermission(),()=>undefined);
 const [requestedPerm,setRequestedPerm]=useState<NotificationPermission|undefined>(undefined);
 const pushPerm=requestedPerm??pushPermFromClient;
 const incomingGroups=groupSettings??null;
 if(!groupBusy&&(serverGroups?.suggestions!==incomingGroups?.suggestions||serverGroups?.notify!==incomingGroups?.notify||(serverGroups===null)!==(incomingGroups===null))){setServerGroups(incomingGroups);setGroups(incomingGroups);}
 const saveGroups=async(next:GroupSettings)=>{setGroupBusy(true);setGroupError(false);try{const r=await fetch('/api/social/settings',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({setting:'meal_groups',value:next})});if(!r.ok)throw Error();setGroups(next);router.refresh();}catch{setGroupError(true);}finally{setGroupBusy(false);}};
 if(serverDefault!==defaultVisibility){setServerDefault(defaultVisibility);setCurrent(defaultVisibility);}
 const save=async(value:MealVisibility,earlier:boolean)=>{setBusy(true);setError(false);try{const r=await fetch('/api/social/settings',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({setting:'default_visibility',value,apply_earlier:earlier})});if(!r.ok)throw Error();if(!earlier)setCurrent(value);setMode(null);router.refresh();}catch{setError(true);}finally{setBusy(false);}};
 const notifyBlocked=pushPerm==='denied';
 const notifyDisabled=!groups?.suggestions||groupBusy||!ready;
 const toggleNotify=async()=>{
  if(!groups||groupBusy)return;
  if(!groups.suggestions)return;
  if(notifyBlocked&&!groups.notify)return;
  const next=!groups.notify;
  if(next&&notifyBlocked)return;
  if(next&&pushPerm==='default'&&typeof Notification!=='undefined'){
   try{
    const perm=await Notification.requestPermission();
    setRequestedPerm(perm);
    if(perm!=='granted')return;
   }catch{return;}
  }
  void saveGroups({...groups,notify:next});
 };
 return <>{groups&&<><button type="button" role="switch" aria-checked={groups.suggestions} disabled={!ready||groupBusy} onClick={()=>void saveGroups({...groups,suggestions:!groups.suggestions})} className="flex min-h-[77px] w-full items-center gap-3 border-b border-hairline px-screen-x py-2 text-left"><span className="flex flex-1 flex-col gap-0.5"><span className="text-[15px] font-semibold">{t('groupSuggestLabel')}</span><span className="text-[13px] text-muted">{t('groupSuggestBody')}</span></span><span aria-hidden className={`h-6 w-10 rounded-full p-0.5 transition ${groups.suggestions?'bg-accent':'bg-hairline'}`}><span className={`block h-5 w-5 rounded-full bg-paper transition ${groups.suggestions?'translate-x-4':''}`}/></span></button>
 <button type="button" role="switch" aria-checked={groups.notify} disabled={notifyDisabled||(notifyBlocked&&!groups.notify)} onClick={()=>void toggleNotify()} className="flex min-h-[77px] w-full items-center gap-3 border-b border-hairline px-screen-x py-2 text-left"><span className="flex flex-1 flex-col gap-0.5"><span className={`text-[15px] font-semibold ${notifyDisabled?'opacity-50':''}`}>{t('groupNotifyLabel')}</span><span className="text-[13px] text-muted">{notifyBlocked&&!groups.notify?t('groupNotifyBlocked'):!groups.suggestions?t('groupNotifyWhenSuggestOff'):t('groupNotifyBody')}</span></span><span aria-hidden className={`h-6 w-10 rounded-full p-0.5 transition ${groups.notify?'bg-accent':'bg-hairline'} ${notifyDisabled?'opacity-50':''}`}><span className={`block h-5 w-5 rounded-full bg-paper transition ${groups.notify?'translate-x-4':''}`}/></span></button>
 {groupError&&<p role="alert" className="px-screen-x py-2 text-detail text-muted">{t('saveFailed')}</p>}</>}
 <button type="button" disabled={!ready||busy} onClick={()=>{setChoice(current);setError(false);setMode('default');}} className="flex min-h-[77px] w-full items-center gap-3 border-b border-hairline px-screen-x py-2 text-left"><AudienceIcon level={current} size={22}/><span className="flex flex-1 flex-col gap-0.5"><span className="text-[15px] font-semibold">{t('defaultVisibility')}</span><span className="text-[13px] text-muted">{t(`levels.${current}`)}</span></span><Icon name="chevron-right" size={18} className="text-muted"/></button>
 <button type="button" disabled={!ready||busy||mealCount===0} onClick={()=>{setChoice(current);setError(false);setMode('earlier');}} className="flex min-h-[77px] w-full items-center gap-3 border-b border-hairline px-screen-x py-2 text-left"><Icon name="days" size={22}/><span className="flex flex-1 flex-col gap-0.5"><span className="text-[15px] font-semibold">{t('changeEarlier')}</span><span className="text-[13px] text-muted">{t('earlierCount',{count:mealCount})}</span></span><Icon name="chevron-right" size={18} className="text-muted"/></button>
 <AudienceSheet open={mode==='default'||mode==='earlier'} title={t(mode==='default'?'defaultVisibility':'earlierMeals')} description={t(mode==='default'?'defaultBody':'earlierBody',{count:mealCount})} value={choice} busy={busy} onClose={()=>setMode(null)} onSelect={value=>{setChoice(value);if(mode==='default')void save(value,false);}}>{error&&<p role="alert" className="py-2 text-detail text-muted">{t('saveFailed')}</p>}{mode==='earlier'&&<Button className="mt-3" disabled={busy} onClick={()=>setMode('confirm')}>{t('applyCount',{count:mealCount})}</Button>}</AudienceSheet>
 <Sheet open={mode==='confirm'} onClose={()=>{if(!busy)setMode(null);}} label={t('earlierConfirm',{count:mealCount,level:t(`levels.${choice}`)})} hideClose modal panelStyle={{paddingTop:12,paddingBottom:34}}><h2 className="text-sheet-head">{t('earlierConfirm',{count:mealCount,level:t(`levels.${choice}`)})}</h2><p className="text-detail">{t('earlierWarning')}</p>{error&&<p role="alert" className="text-detail text-muted">{t('saveFailed')}</p>}<Button disabled={busy} onClick={()=>void save(choice,true)}>{t('changeCount',{count:mealCount})}</Button><Button variant="secondary" disabled={busy} onClick={()=>setMode(null)}>{t('cancel')}</Button></Sheet></>;
}