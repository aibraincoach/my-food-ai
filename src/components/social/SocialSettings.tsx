'use client';
import {useState,useSyncExternalStore} from 'react';
import {useRouter} from 'next/navigation';
import {useTranslations} from 'next-intl';
import Link from 'next/link';
import Avatar from '@/components/Avatar';
import {HANDLE_MAX_LENGTH} from '@/lib/auth/handle';
import {Button} from '@/components/ui/Button';
import {Sheet} from '@/components/ui/Sheet';
import {MEAL_VISIBILITIES,type MealVisibility,type FollowAction} from '@/lib/social/visibility';
export type SocialConnection={handle:string;avatar_url:string|null;direction:'incoming'|'outgoing';status:'pending'|'accepted'};
// Keep server-rendered inputs inert until their client handlers are attached.
const subscribeReady=()=>()=>{};
const clientReady=()=>true,serverReady=()=>false;
export default function SocialSettings({handle,showSocial,defaultVisibility,connections}:{handle:string;showSocial:boolean;defaultVisibility:MealVisibility;connections:SocialConnection[]}){
 const ready=useSyncExternalStore(subscribeReady,clientReady,serverReady);
 const t=useTranslations('social'),router=useRouter();
 const [search,setSearch]=useState(''),[person,setPerson]=useState<{handle:string;avatar_url:string|null}|null|undefined>();
 const [currentShow,setCurrentShow]=useState(showSocial),[currentDefault,setCurrentDefault]=useState(defaultVisibility);
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[choice,setChoice]=useState<MealVisibility|null>(null);
 const save=async(path:string,method:string,body:unknown)=>{setBusy(true);setError('');try{const response=await fetch(path,{method,headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});if(!response.ok)throw Error();router.refresh();return true;}catch{setError(t('saveFailed'));return false;}finally{setBusy(false);}};
 const follow=(action:FollowAction,target:string)=>save('/api/social/follow','POST',{action,handle:target});
 const rows=(direction:SocialConnection['direction'],status:SocialConnection['status'])=>connections.filter(row=>row.direction===direction&&row.status===status);
 const outgoing=person?connections.find(row=>row.direction==='outgoing'&&row.handle===person.handle):null;
 const renderRows=(values:SocialConnection[],actions:FollowAction[])=><ul className="divide-y divide-line">{values.map(row=><li key={row.handle} className="flex flex-wrap items-center gap-3 py-3"><Avatar handle={row.handle} publicUrl={row.avatar_url} sizePx={32}/><span data-i18n-stored="handle" className="min-w-0 flex-1 break-words">{row.handle}</span>{actions.map(action=><button key={action} disabled={busy||!ready} type="button" onClick={()=>{void follow(action,row.handle);}} className="min-h-tap px-2 text-[14px] underline underline-offset-2">{t(`actions.${action}`)}</button>)}</li>)}</ul>;
 return <div className="flex flex-col gap-6 px-screen-x py-4">
  {currentShow&&<Link href="/social" className="flex min-h-tap items-center underline underline-offset-2">{t('feedTitle')}</Link>}
  <section className="flex flex-col gap-3"><h2 className="text-body font-semibold">{t('findTitle')}</h2><form className="flex flex-col gap-2" onSubmit={async event=>{event.preventDefault();if(busy||!search.trim())return;setBusy(true);setError('');try{const response=await fetch('/api/social/person?handle='+encodeURIComponent(search.trim()));if(!response.ok)throw Error();const data=await response.json();setPerson(data.people?.[0]??null);}catch{setError(t('loadFailed'));}finally{setBusy(false);}}}>
   <label htmlFor="social-handle" className="text-meta">{t('handle')}</label><input id="social-handle" disabled={!ready} value={search} onChange={event=>setSearch(event.target.value)} maxLength={HANDLE_MAX_LENGTH} autoCapitalize="none" autoComplete="off" className="min-h-tap rounded-field border border-line bg-field px-3"/>
   <Button type="submit" disabled={busy||!ready||!search.trim()}>{t('find')}</Button>
  </form>{person===null&&<p role="status" className="text-meta text-muted">{t('notFound')}</p>}
  {person&&<div className="flex flex-wrap items-center gap-3"><Avatar handle={person.handle} publicUrl={person.avatar_url} sizePx={32}/><span data-i18n-stored="handle" className="min-w-0 flex-1 break-words">{person.handle}</span>{person.handle!==handle&&(outgoing?<button disabled={busy||!ready} onClick={()=>{void follow(outgoing.status==='pending'?'cancel':'unfollow',person.handle);}} className="min-h-tap px-2 underline">{outgoing.status==='pending'?t('requested'):t('following')}</button>:<Button disabled={busy||!ready} onClick={()=>{void follow('request',person.handle);}}>{t('actions.request')}</Button>)}</div>}
  </section>
  <section><h2 className="text-body font-semibold">{t('requests')}</h2>{renderRows(rows('incoming','pending'),['approve','decline'])}{!rows('incoming','pending').length&&<p className="text-meta text-muted">{t('noRequests')}</p>}</section>
  <section><h2 className="text-body font-semibold">{t('followers')}</h2>{renderRows(rows('incoming','accepted'),['remove'])}</section>
  <section><h2 className="text-body font-semibold">{t('following')}</h2>{renderRows(rows('outgoing','accepted'),['unfollow'])}{renderRows(rows('outgoing','pending'),['cancel'])}</section>
  <section className="flex flex-col gap-3 border-t border-line pt-4"><label className="flex min-h-tap items-center justify-between gap-3"><span>{t('showSocial')}</span><input type="checkbox" role="switch" checked={currentShow} disabled={busy||!ready} onChange={async event=>{const previous=currentShow,value=event.target.checked;setCurrentShow(value);if(!await save('/api/social/settings','PATCH',{setting:'show_social',value}))setCurrentShow(previous);}} className="size-5"/></label>
   <label htmlFor="new-meal-visibility">{t('defaultVisibility')}</label><select id="new-meal-visibility" disabled={busy||!ready} value={choice??currentDefault} onChange={event=>{setError('');setChoice(event.target.value as MealVisibility);}} className="min-h-tap rounded-field border border-line bg-field px-3">{MEAL_VISIBILITIES.map(level=><option key={level} value={level}>{t(`levels.${level}`)}</option>)}</select>
   <p className="text-meta text-muted">{t('photoAddressNotice')}</p>
  </section>
  {error&&choice===null&&<p role="alert" className="text-detail text-muted">{error}</p>}
  <Sheet open={choice!==null} onClose={()=>{if(!busy){setChoice(null);setError('');}}} label={t('applyEarlier')}><h2 className="text-sheet-head">{t('applyEarlier')}</h2>{error&&<p role="alert" className="text-detail text-muted">{error}</p>}{[true,false].map(apply=><Button key={String(apply)} disabled={busy||!ready} variant={apply?'primary':'secondary'} onClick={async()=>{if(choice&&await save('/api/social/settings','PATCH',{setting:'default_visibility',value:choice,apply_earlier:apply})){setCurrentDefault(choice);setChoice(null);}}}>{apply?t('yes'):t('no')}</Button>)}</Sheet>
 </div>;
}
