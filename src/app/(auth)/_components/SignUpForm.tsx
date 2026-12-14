'use client';

import {useTranslations} from 'next-intl';
import {startTransition,useActionState,useEffect,useRef,useState,type ReactNode} from 'react';
import {signUp,type SignUpState} from '@/lib/auth/actions';
import {HANDLE_MAX_LENGTH} from '@/lib/auth/handle';
import HCaptcha from '@/components/HCaptcha';
import {ActionButton} from '@/components/ui/ActionButton';
import {AuthField} from './AuthField';
import {AuthBackRow,AuthErrorBanner,AuthHeader} from './AuthPieces';

const initial:SignUpState={error:null,email:'',handle:'',handleError:null};

export default function SignUpForm({returnTo,accountLink,notices,busyLabel}:{returnTo?:string|null;accountLink?:ReactNode;notices?:ReactNode;busyLabel:string}){
 const t=useTranslations('auth');
 const form=useRef<HTMLFormElement>(null);
 const [chooseHandle,setChooseHandle]=useState(false);
 // The handle typed so far survives going back to fix the email.
 const [handleDraft,setHandleDraft]=useState<string|null>(null);
 // An error belongs to the attempt that produced it: hidden once the person moves between steps.
 const [dismissed,setDismissed]=useState<SignUpState|null>(null);
 const [state,submit,pending]=useActionState(async(previous:SignUpState,data:FormData)=>{
  const next=await signUp(previous,data);
  if(next.error&&!next.handleError)setChooseHandle(false);
  return next;
 },initial);

 const wentBack=useRef(false);
 useEffect(()=>{
  if(chooseHandle)form.current?.querySelector<HTMLInputElement>('input[name="handle"]')?.focus();
  else if(wentBack.current){wentBack.current=false;form.current?.querySelector<HTMLInputElement>('input[name="email"]')?.focus();}
 },[chooseHandle]);

 function advance(){
  if(form.current?.reportValidity()){setDismissed(state);setChooseHandle(true);}
 }
 function back(){
  if(pending)return;
  // Going back keeps the email; the password is typed again (PM, Dec 14).
  const password=form.current?.querySelector<HTMLInputElement>('input[name="password"]');
  if(password)password.value='';
  wentBack.current=true;setDismissed(state);setChooseHandle(false);
 }

 // Step 2 keeps a way back to fix the email (Round 42's back row): the email
 // and the agreement are kept; back() empties the password.
 return <>
  {chooseHandle?<AuthBackRow onClick={back}>{t('back')}</AuthBackRow>:null}
  <AuthHeader title={t(chooseHandle?'chooseHandle':'createYourAccount')} align="start"/>
  <form ref={form} method="post" onKeyDown={event=>{
   if(!chooseHandle&&event.key==='Enter'&&!event.nativeEvent.isComposing&&event.nativeEvent.keyCode!==229&&event.target instanceof HTMLInputElement){
    event.preventDefault();
    advance();
   }
  }} onSubmit={event=>{
   event.preventDefault();
   if(!chooseHandle){advance();return;}
   if(pending)return;
   const data=new FormData(event.currentTarget);
   startTransition(()=>submit(data));
  }} className="flex flex-col gap-3">
   {returnTo?<input type="hidden" name="returnTo" value={returnTo}/>:null}
   <div className={chooseHandle?'hidden':'flex flex-col gap-3'}>
    <AuthField label={t('email')} name="email" type="email" required autoComplete="email" placeholder={t('emailPlaceholder')} defaultValue={state.email}/>
    <AuthField label={t('password')} name="password" type="password" required autoComplete="new-password" placeholder={t('password')}/>
   </div>
   {chooseHandle?<AuthField label={t('handle')} name="handle" type="text" required autoComplete="nickname" maxLength={HANDLE_MAX_LENGTH} placeholder={t('handlePlaceholder')} defaultValue={handleDraft??state.handle} onChange={event=>setHandleDraft(event.currentTarget.value)} help={t('handleHelp')} error={state.handleError??undefined}/>:null}
   <HCaptcha showNotice={false}/>
   {state.error&&state!==dismissed?<AuthErrorBanner>{state.error}</AuthErrorBanner>:null}
   {chooseHandle?<ActionButton type="submit" busyLabel={busyLabel} pending={pending}>{t('createAccount')}</ActionButton>:<ActionButton busyLabel={busyLabel} onClick={advance}>{t('continue')}</ActionButton>}
  </form>
  {/* Step 2 creates the account: hCaptcha's notice and the agreement stay on both steps. */}
  {!chooseHandle&&accountLink}
  {notices}
 </>;
}
