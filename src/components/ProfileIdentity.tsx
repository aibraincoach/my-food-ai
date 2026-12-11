'use client';
import {useState,useSyncExternalStore,type ReactNode} from 'react';
import {useRouter} from 'next/navigation';
import {useTranslations} from 'next-intl';
import Avatar from '@/components/Avatar';
import ProfileAvatarControl from '@/components/ProfileAvatarControl';
import {Button} from '@/components/ui/Button';
import {Icon} from '@/components/ui/Icon';
import {Sheet} from '@/components/ui/Sheet';
import {parseDisplayName} from '@/lib/social/display-name';
import {editedProfileName,PROFILE_NAME_EDIT_LIMIT} from '@/lib/profile/display-name-editor';
const subscribeReady=()=>()=>{};
export default function ProfileIdentity({userId,handle,initialName,initialMediaId,children,notifications}:{userId:string;handle:string;initialName:string|null;initialMediaId:string|null;children:ReactNode;notifications?:ReactNode}){
 const t=useTranslations('profile'),ts=useTranslations('social'),tp=useTranslations('postMenu'),router=useRouter();
 const ready=useSyncExternalStore(subscribeReady,()=>true,()=>false);
 const [name,setName]=useState(initialName),[mediaId,setMediaId]=useState(initialMediaId),[open,setOpen]=useState(false),[draft,setDraft]=useState(initialName??''),[busy,setBusy]=useState(false),[error,setError]=useState(false);
 const [serverIdentity,setServerIdentity]=useState({name:initialName,mediaId:initialMediaId});
 // Refresh server identity without replacing this account's editor. An open
 // draft is local work; unchanged stale props also cannot undo an optimistic save.
 if(serverIdentity.name!==initialName||serverIdentity.mediaId!==initialMediaId){
  setServerIdentity({name:initialName,mediaId:initialMediaId});
  if(serverIdentity.name!==initialName){setName(initialName);if(!open)setDraft(initialName??'');}
  if(serverIdentity.mediaId!==initialMediaId)setMediaId(initialMediaId);
 }
 const count=[...draft].length,parsed=parseDisplayName(draft);
 const edit=()=>{setDraft(name??'');setError(false);setOpen(true);};
 const close=()=>{if(!busy)setOpen(false);};
 const save=async()=>{
  if(busy||count>PROFILE_NAME_EDIT_LIMIT||!parsed.ok)return;
  setBusy(true);setError(false);
  try{
   const response=await fetch('/api/profile/display-name',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({display_name:parsed.value})});
   const payload=await response.json();
   if(!response.ok||payload.display_name!==parsed.value)throw Error('Profile name save failed');
   setName(parsed.value);setOpen(false);router.refresh();
  }catch{setError(true);}finally{setBusy(false);}
 };
 return <>
  <header className="flex h-top-safe items-center justify-between px-screen-x desktop:pt-2"><h1 className="text-title">{t('title')}</h1><div className="flex items-center gap-1">{notifications}<a href="#profile-settings" aria-label={ts('settings')} className="flex size-tap items-center justify-center"><Icon name="settings" size={21}/></a></div></header>
  <div className="flex items-center gap-4 px-screen-x pb-2 pt-2 desktop:gap-6 desktop:px-0 desktop:py-4">
   <Avatar userId={userId} mediaId={mediaId} handle={handle} sizePx={84} emptyPlaceholder textClassName="text-[32px] font-semibold"/>
   <div className="min-w-0 flex-1"><h2 className="break-words text-[22px] font-semibold tracking-[-0.3px] desktop:text-[24px]" data-i18n-stored={name?'display_name':'handle'}>{name??'@'+handle}</h2>{name&&<p className="mt-0.5 text-[14px] text-muted" data-i18n-stored="handle">@{handle}</p>}</div>
  </div>
  {children}
  <div className="space-y-3 px-screen-x pb-3 desktop:px-0">
   {!name&&<button type="button" disabled={!ready} onClick={edit} className="flex min-h-[64px] w-full items-center gap-3 rounded-field bg-field px-4 text-left disabled:opacity-50"><Icon name="profile" size={20}/><span className="flex-1"><span className="block text-[15px] font-semibold">{t('addName')}</span><span className="block text-[13px]">{t('addNameHelp')}</span></span><Icon name="chevron-right" size={18}/></button>}
   <Button variant="secondary" disabled={!ready} onClick={edit}>{t('editProfile')}</Button>
  </div>
  <Sheet open={open} onClose={close} label={t('editProfile')} modal hideClose hideHandle panelStyle={{height:'100dvh',maxHeight:'100dvh',paddingTop:'env(safe-area-inset-top)',paddingBottom:'calc(32px + env(safe-area-inset-bottom))',borderRadius:0}} initialFocus="#profile-name">
   <header className="relative flex min-h-tap items-center justify-center"><button type="button" aria-label={tp('cancel')} disabled={busy} onClick={close} className="absolute left-0 flex size-tap items-center justify-center"><Icon name="back" size={21}/></button><h2 className="text-[17px] font-semibold">{t('editProfile')}</h2></header>
   <div className="flex justify-center pb-7 pt-5"><ProfileAvatarControl key={mediaId??''} userId={userId} handle={handle} initialMediaId={mediaId} variant="editor" onIdentityChange={setMediaId}/></div>
   <form onSubmit={event=>{event.preventDefault();void save();}} className="space-y-5">
    <div><label htmlFor="profile-name" className="mb-2 block text-[14px]">{t('name')}</label><div className="flex h-field-h items-center gap-2 rounded-field border border-text px-4 focus-within:ring-1 focus-within:ring-text"><input id="profile-name" autoComplete="name" disabled={busy} value={draft} onChange={event=>setDraft(editedProfileName(draft,event.target.value))} aria-describedby="profile-name-help profile-name-count" className="min-w-0 flex-1 bg-transparent text-[15px] outline-none"/><span id="profile-name-count" className="shrink-0 text-[12px] text-muted" aria-live="polite">{count}/{PROFILE_NAME_EDIT_LIMIT}</span></div><p id="profile-name-help" className="mt-2 text-[13px] leading-[1.4]">{t('nameHelp',{handle,state:count===0?'empty':count>=PROFILE_NAME_EDIT_LIMIT?'limit':'other'})}</p></div>
    {error&&<p role="alert" className="text-detail text-accent-deep">{ts('saveFailed')}</p>}
    <Button type="submit" disabled={!ready||busy||count>PROFILE_NAME_EDIT_LIMIT||!parsed.ok}>{busy?tp('saving'):tp('save')}</Button>
   </form>
  </Sheet>
 </>;
}
