'use client';
import {useTranslations} from 'next-intl';
import {useActionState,useEffect,useRef,useState,useTransition,type FormEvent,type MouseEvent} from 'react';
import Link from 'next/link';
import {unstable_rethrow} from 'next/navigation';
import {enter} from '@/lib/auth/actions';
import {authErrorText} from '@/lib/auth/error-codes';
import {validEmail} from '@/lib/auth/valid-email';
import {entryMove,moveEntry,type EntryMove,type EntryState} from '@/lib/auth/entry-steps';
import HCaptcha,{HCaptchaPreload} from '@/components/HCaptcha';
import {ActionButton} from '@/components/ui/ActionButton';
import {AuthField} from './AuthField';
import {authBack,AuthErrorBanner,AuthHeader} from './AuthPieces';
import {Icon} from '@/components/ui/Icon';
import {keepTypedEmail} from '@/lib/auth/typed-email';

const FIELD_ERRORS=['validEmail','passwordLength','weakPassword'];
const TITLES={email:'entryTitle',password:'welcome',create:'createYourAccount'} as const;

/** One entry for everyone: an email, then a password, or a new account from the same page. The next step is the same
 * for every email, so it never says whether an account exists. */
export default function EntryForm({initial,returnTo,busyLabel}:{initial:EntryState;returnTo?:string|null;busyLabel:string}){
 const t=useTranslations('auth');
 // Before the scripts load, the form posts to the server by itself and the answer comes back as this state.
 const [posted,post]=useActionState(enter,initial);
 const [local,setLocal]=useState<{after:EntryState;now:EntryState}|null>(null);
 const now=local?.after===posted?local.now:posted,{step,next,email,error}=now;
 const show=(state:EntryState)=>setLocal({after:posted,now:state});
 const [pending,startTransition]=useTransition(),sending=useRef(false),box=useRef<HTMLDivElement>(null),shown=useRef(step);
 useEffect(()=>{if(shown.current===step)return;shown.current=step;box.current?.querySelector<HTMLInputElement>(step==='email'?'input[name="email"]:not([type="hidden"])':'[name="password"]')?.focus();},[step]);
 function submit(event:FormEvent<HTMLFormElement>){
  event.preventDefault();
  if(sending.current)return;
  const values=new FormData(event.currentTarget);sending.current=true;
  if(error)show({...now,error:null});
  startTransition(async()=>{
   // Success ends in redirect(). The form stays locked until the page changes; only an answer unlocks it.
   try{const state=await enter(now,values);if(state){show(state);sending.current=false;}}
   catch(thrown){unstable_rethrow(thrown);show({...now,error:'unreachable'});sending.current=false;}
  });
 }
 function move(event:MouseEvent<HTMLButtonElement>){
  event.preventDefault();
  const to=entryMove(event.currentTarget.value),typed=box.current?.querySelector<HTMLInputElement>('input[name="email"][type="email"]')?.value.trim()??'';
  if(to&&!sending.current)show(moveEntry(to,{next,email:validEmail(typed)?typed:email}));
 }
 const link=(to:EntryMove,text:string)=><button type="submit" form="entry-moves" name="intent" value={to} onClick={move} className="mfaAuth-link">{text}</button>;
 const message=error?authErrorText(t,error):undefined,inField=Boolean(error&&FIELD_ERRORS.includes(error)),passwordError=inField&&error!=='validEmail'?message:undefined;
 const carried=<><input type="hidden" name="next" value={next}/>{returnTo?<input type="hidden" name="returnTo" value={returnTo}/>:null}</>;
 // The same press again: what was typed is still in the form.
 const again=<button type="submit" disabled={pending} className="inline-flex h-10 shrink-0 items-center gap-2 rounded-[20px] border border-line bg-white px-4 text-[14px] font-semibold">{pending?<span aria-hidden="true" className="size-[14px] animate-spin rounded-full border-[1.5px] border-current border-e-transparent motion-reduce:animate-none"/>:null}{t('tryAgain')}</button>;
 const bar=message&&!inField?<AuthErrorBanner action={error==='unreachable'?again:undefined}>{message}</AuthErrorBanner>:null;
 const button='!rounded-[24px] text-[15px]';
 return <div ref={box} data-entry-step={step} className="flex flex-1 flex-col justify-end gap-[14px] desktop:flex-none">
  {step==='email'?<div className="mfaAuth-intro">
   {/* eslint-disable-next-line @next/next/no-img-element -- the app's own small icon, already made at this size */}
   <img src="/icons/icon-192.png" alt="" width={56} height={56} className="w-14 rounded-[14px]"/>
   <p className="text-[22px] font-semibold leading-[1.3]">{t('introTitle')}</p><p className="mt-1 text-[14px] leading-[1.5] text-muted">{t('introLine')}</p>
  </div>:null}
  {step==='password'?<button type="submit" form="entry-moves" name="intent" value="change" onClick={move} className={authBack}><Icon name="back" size={20} aria-hidden="true"/>{t('back')}</button>:null}
  <AuthHeader title={t(TITLES[step])} line={step==='password'?email:undefined}/>
  {/* The moves have a form of their own, so Enter in a field always means the main button. */}
  <form id="entry-moves" action={post} hidden>{carried}<input type="hidden" name="email" value={email}/></form>
  {step==='email'?<form key="email" action={post} noValidate className="flex flex-col gap-[14px]" onSubmit={event=>{
   event.preventDefault();
   const typed=String(new FormData(event.currentTarget).get('email')??'').trim();
   show(validEmail(typed)?{step:next,next,email:typed,error:null}:{step:'email',next,email:typed,error:'validEmail'});
  }}>
   {carried}<input type="hidden" name="intent" value="email"/>
   {bar}
   <AuthField label={t('email')} name="email" type="email" required autoComplete="username" autoCapitalize="none" spellCheck={false} placeholder={t('emailPlaceholder')} defaultValue={email} error={inField?message:undefined}/>
   <ActionButton type="submit" busyLabel={busyLabel} className={button}>{t('continue')}</ActionButton>
   <HCaptchaPreload/>
  </form>:<form key={step} action={post} noValidate onSubmit={submit} className="flex flex-col gap-[14px]">
   {carried}<input type="hidden" name="intent" value={step}/>
   <HCaptcha showNotice={false}/>
   {bar}
   {step==='create'?<AuthField label={t('email')} name="email" type="email" required autoComplete="username" autoCapitalize="none" spellCheck={false} placeholder={t('emailPlaceholder')} defaultValue={email} error={error==='validEmail'?message:undefined}/>
    /* A real field, so that a password manager fills and saves the email with the password. */
    :<input name="email" type="email" autoComplete="username" readOnly tabIndex={-1} aria-hidden="true" value={email} className="sr-only"/>}
   <AuthField label={t('password')} name="password" type="password" required autoComplete={step==='create'?'new-password':'current-password'} placeholder={t('password')} help={step==='create'&&!passwordError?t('passwordRule'):undefined} error={passwordError}/>
   <ActionButton type="submit" busyLabel={busyLabel} pending={pending} className={button}>{t(step==='create'?'createAccount':'signIn')}</ActionButton>
  </form>}
  {step==='password'?<Link href="/reset-password" onClick={()=>keepTypedEmail(email)} className="mfaAuth-link self-center">{t('forgotPassword')}</Link>:null}
  <p className="mfaAuth-swap flex min-h-tap flex-wrap items-center justify-center gap-x-[6px] text-[14px]">
   {step==='create'?<>{t('haveAccount')}{link('to-password',t('signIn'))}</>:<>{t('newHere')}{link('to-create',t('createAnAccount'))}</>}
  </p>
 </div>;
}
