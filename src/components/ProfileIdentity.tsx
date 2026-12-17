'use client';
import {useState,useSyncExternalStore,type ReactNode} from 'react';
import {useRouter} from 'next/navigation';
import {useTranslations} from 'next-intl';
import Avatar from '@/components/Avatar';
import {ProfileShare} from '@/components/MealShare';
import {profileActionClass} from '@/components/ui/profileAction';
import ProfileAvatarControl from '@/components/ProfileAvatarControl';
import {refreshProfileIdentity} from '@/components/PostHandle';
import UndoToast from '@/components/UndoToast';
import {Button} from '@/components/ui/Button';
import {Icon} from '@/components/ui/Icon';
import {Sheet} from '@/components/ui/Sheet';
import {parseDisplayName} from '@/lib/social/display-name';
import {editedProfileName,PROFILE_NAME_EDIT_LIMIT} from '@/lib/profile/display-name-editor';
import {HANDLE_MAX_LENGTH,normalizeHandle} from '@/lib/auth/handle';
// The handle route's answers. Field answers sit under the field, account
// answers under Save, and an unavailable server is a toast (Round 46).
const HANDLE_FIELD_CODES=['handleInvalid','handleTaken','handleUnchanged'] as const;
const HANDLE_ACCOUNT_CODES=['handleSignedOut','handleForbidden'] as const;
type HandleCode=typeof HANDLE_FIELD_CODES[number]|typeof HANDLE_ACCOUNT_CODES[number]|'handleFailure';
const handleCode=(value:unknown):HandleCode=>([...HANDLE_FIELD_CODES,...HANDLE_ACCOUNT_CODES] as readonly unknown[]).includes(value)?value as HandleCode:'handleFailure';
const subscribeReady=()=>()=>{};
export default function ProfileIdentity({userId,handle:initialHandle,handleHelp,guest=false,initialName,initialMediaId,children,notifications}:{userId:string;handle:string|null;handleHelp:string;guest?:boolean;initialName:string|null;initialMediaId:string|null;children:ReactNode;notifications?:ReactNode}){
 const t=useTranslations('profile'),ts=useTranslations('social'),tp=useTranslations('postMenu'),ta=useTranslations('api'),router=useRouter();
 const ready=useSyncExternalStore(subscribeReady,()=>true,()=>false);
 const [name,setName]=useState(initialName),[mediaId,setMediaId]=useState(initialMediaId),[open,setOpen]=useState(false),[draft,setDraft]=useState(initialName??''),[busy,setBusy]=useState(false),[error,setError]=useState(false);
 const [handle,setHandle]=useState(initialHandle),[handleDraft,setHandleDraft]=useState(initialHandle??''),[handleError,setHandleError]=useState<{field:boolean;text:string}|null>(null),[handleToast,setHandleToast]=useState(0);
 const apiError=(code:HandleCode)=>ta(code),displayErrorText=(code:HandleCode)=>(HANDLE_FIELD_CODES as readonly string[]).includes(code);
 const [serverIdentity,setServerIdentity]=useState({name:initialName,mediaId:initialMediaId,handle:initialHandle});
 // Refresh server identity without replacing this account's editor. An open
 // draft is local work; unchanged stale props also cannot undo an optimistic save.
 if(serverIdentity.name!==initialName||serverIdentity.mediaId!==initialMediaId||serverIdentity.handle!==initialHandle){
  setServerIdentity({name:initialName,mediaId:initialMediaId,handle:initialHandle});
  if(serverIdentity.handle!==initialHandle){setHandle(initialHandle);if(!open)setHandleDraft(initialHandle??'');}
  if(serverIdentity.name!==initialName){setName(initialName);if(!open)setDraft(initialName??'');}
  if(serverIdentity.mediaId!==initialMediaId)setMediaId(initialMediaId);
 }
 const count=[...draft].length,parsed=parseDisplayName(draft);
 // The route trims: a whitespace-only edit is no change (review H1).
 const handleChanged=!guest&&(normalizeHandle(handleDraft)??handleDraft)!==(handle??''),nameChanged=parsed.ok&&parsed.value!==name;
 // Only an edited name is held to the 50-character editor limit: an older
 // 51-80 character name left as it is must not block a handle-only save.
 const nameBlocked=draft!==(name??'')&&(count>PROFILE_NAME_EDIT_LIMIT||!parsed.ok);
 const edit=()=>{setDraft(name??'');setHandleDraft(handle??'');setError(false);setHandleError(null);setOpen(true);};
 const close=()=>{if(!busy)setOpen(false);};
 // The handle is saved first: a refused handle keeps the sheet open with both
 // typed values, and the name is only sent once the handle has been accepted.
 const saveHandle=async():Promise<boolean>=>{
  if(!normalizeHandle(handleDraft)){setHandleError({field:displayErrorText('handleInvalid'),text:apiError('handleInvalid')});return false;}
  try{
   const response=await fetch('/api/profile/handle',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({handle:normalizeHandle(handleDraft)})});
   const payload=await response.json().catch(()=>null);
   if(response.ok&&typeof payload?.handle==='string'&&payload.handle){
    // Refresh now: server-rendered links must leave the old handle even if
    // the name save that follows fails (review H2).
    setHandle(payload.handle);setHandleDraft(payload.handle);refreshProfileIdentity();router.refresh();
    window.dispatchEvent(new CustomEvent('profile-identity-changed',{detail:{handle:payload.handle}}));
    return true;
   }
   // A 200 without a handle may still have changed it: resync from the server.
   if(response.ok){refreshProfileIdentity();router.refresh();window.dispatchEvent(new CustomEvent('profile-identity-changed',{detail:{}}));}
   const code=response.ok?'handleFailure':handleCode(payload?.message_code);
   if(code==='handleFailure')setHandleToast(n=>n+1);else setHandleError({field:displayErrorText(code),text:apiError(code)});
  }catch{setHandleToast(n=>n+1);}
  return false;
 };
 const save=async()=>{
  if(busy||nameBlocked||!(handleChanged||nameChanged))return;
  setBusy(true);setError(false);setHandleError(null);
  try{
   if(handleChanged&&!await saveHandle())return;
   if(!nameChanged||!parsed.ok){setOpen(false);return;}
   const response=await fetch('/api/profile/display-name',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({display_name:parsed.value})});
   const payload=await response.json();
   if(!response.ok||payload.display_name!==parsed.value)throw Error('Profile name save failed');
   setName(parsed.value);setOpen(false);router.refresh();
  }catch{setError(true);}finally{setBusy(false);}
 };
 const fieldError=handleError?.field?handleError.text:null,accountError=handleError&&!handleError.field?handleError.text:null;
 return <>
  <header className="flex h-top-safe items-center justify-between px-screen-x desktop:pt-2"><h1 className="text-title">{t('title')}</h1><div className="flex items-center gap-1">{notifications}<a href="#profile-settings" aria-label={ts('settings')} className="flex size-tap items-center justify-center"><Icon name="settings" size={21}/></a></div></header>
  <div className="flex items-center gap-4 px-screen-x pb-2 pt-2 desktop:gap-6 desktop:px-0 desktop:py-4">
   <Avatar userId={userId} mediaId={mediaId} handle={handle??''} sizePx={84} emptyPlaceholder textClassName="text-[32px] font-semibold"/>
   <div className="min-w-0 flex-1"><h2 className="break-words text-[22px] font-semibold tracking-[-0.3px] desktop:text-[24px]" data-i18n-stored={name?'display_name':'handle'}>{name??(handle?'@'+handle:'')}</h2>{name&&handle&&<p className="mt-0.5 text-[14px] text-muted" data-i18n-stored="handle">@{handle}</p>}</div>
  </div>
  {children}
  <div className="space-y-3 px-screen-x pb-3 desktop:px-0">
   {!name&&<button type="button" disabled={!ready} onClick={edit} className="flex min-h-[64px] w-full items-center gap-3 rounded-field bg-field px-4 text-left disabled:opacity-50"><Icon name="profile" size={20}/><span className="flex-1"><span className="block text-[15px] font-semibold">{t('addName')}</span><span className="block text-[13px]">{t('addNameHelp')}</span></span><Icon name="chevron-right" size={18}/></button>}
   <div className="flex gap-2"><div className="min-w-0 flex-1"><Button variant="secondary" className={profileActionClass} disabled={!ready} onClick={edit}>{t('editProfile')}</Button></div>{handle&&<ProfileShare handle={handle} name={name} signedIn={!guest}/>}</div>
  </div>
  <Sheet open={open} onClose={close} label={t('editProfile')} modal hideClose hideHandle panelStyle={{height:'100dvh',maxHeight:'100dvh',paddingTop:'env(safe-area-inset-top)',paddingBottom:'calc(32px + env(safe-area-inset-bottom))',borderRadius:0}} initialFocus="#profile-name">
   <header className="relative flex min-h-tap items-center justify-center"><button type="button" aria-label={tp('cancel')} disabled={busy} onClick={close} className="absolute left-0 flex size-tap items-center justify-center"><Icon name="back" size={21}/></button><h2 className="text-[17px] font-semibold">{t('editProfile')}</h2></header>
   <div className="flex justify-center pb-7 pt-5"><ProfileAvatarControl key={mediaId??''} userId={userId} handle={handle??''} initialMediaId={mediaId} variant="editor" onIdentityChange={setMediaId}/></div>
   <form onSubmit={event=>{event.preventDefault();void save();}} className="space-y-5">
    <div><label htmlFor="profile-name" className="mb-2 block text-[14px]">{t('name')}</label><div className="flex h-field-h items-center gap-2 rounded-field border border-text px-4 focus-within:ring-1 focus-within:ring-text"><input id="profile-name" autoComplete="name" disabled={busy} value={draft} onChange={event=>setDraft(editedProfileName(draft,event.target.value))} aria-describedby="profile-name-help profile-name-count" className="min-w-0 flex-1 bg-transparent text-[15px] outline-none"/><span id="profile-name-count" className="shrink-0 text-[12px] text-muted" aria-live="polite">{count}/{PROFILE_NAME_EDIT_LIMIT}</span></div><p id="profile-name-help" className="mt-2 text-[13px] leading-[1.4]">{t('nameHelp',{handle:handle??'',state:count===0?'empty':count>=PROFILE_NAME_EDIT_LIMIT?'limit':'other'})}</p></div>
    {guest?(handle?<p className="flex gap-2 text-[14px]"><span>{ts('handle')}</span><span data-i18n-stored="handle">{'@'+handle}</span></p>:null):<div><label htmlFor="profile-handle" className="mb-2 block text-[14px]">{ts('handle')}</label><div className={`flex h-field-h items-center rounded-field border px-4 focus-within:ring-1 ${fieldError?'border-accent-deep focus-within:ring-accent-deep':'border-text focus-within:ring-text'}`}><input id="profile-handle" autoComplete="username" autoCapitalize="none" spellCheck={false} maxLength={HANDLE_MAX_LENGTH} disabled={busy} value={handleDraft} onChange={event=>{setHandleDraft(event.target.value);setHandleError(null);}} aria-invalid={fieldError?true:undefined} aria-describedby="profile-handle-help" className="min-w-0 flex-1 bg-transparent text-[15px] outline-none"/></div><p id="profile-handle-help" aria-live={fieldError?undefined:'polite'} role={fieldError?'alert':undefined} className={`mt-2 text-[13px] leading-[1.4] ${fieldError?'text-accent-deep':''}`}>{fieldError?fieldError:handleHelp}</p></div>}
    {error&&<p role="alert" className="text-detail text-accent-deep">{ts('saveFailed')}</p>}
    <Button type="submit" disabled={!ready||busy||nameBlocked||!(handleChanged||nameChanged)}>{busy?tp('saving'):tp('save')}</Button>
    {accountError&&<p role="alert" className="text-detail text-accent-deep">{accountError}</p>}
   </form>
  </Sheet>
  {handleToast>0&&<UndoToast key={handleToast} text={ta('handleFailure')} ms={6000}/>}
 </>;
}
