'use client';

import {useTranslations} from 'next-intl';
import {useRef, useState, useTransition, type FormEvent} from 'react';
import Link from 'next/link';
import {unstable_rethrow} from 'next/navigation';
import {signIn, signInWithFeedback} from '@/lib/auth/actions';
import {authErrorText,type AuthError} from '@/lib/auth/error-codes';
import HCaptcha from '@/components/HCaptcha';
import {ActionButton} from '@/components/ui/ActionButton';
import {AuthField} from './AuthField';
import {AuthErrorBanner} from './AuthPieces';

export default function EmailSignInForm({error,returnTo,busyLabel}:{error?:AuthError;returnTo?:string|null;busyLabel:string}) {
  const t=useTranslations('auth');
  const [failure,setFailure]=useState(error);
  const [pending,startTransition]=useTransition();
  const submitting=useRef(false);
  function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(submitting.current)return;
    const values=new FormData(event.currentTarget);
    submitting.current=true;
    setFailure(undefined);
    startTransition(async()=>{
      // Success ends in redirect(). Whether Next rejects or resolves that promise,
      // the form stays locked until the page changes; only a failure unlocks it.
      try{const failed=await signInWithFeedback(values);if(failed){setFailure(failed);submitting.current=false;}}
      catch(thrown){unstable_rethrow(thrown);setFailure('signinFailure');submitting.current=false;}
    });
  }
  return <form action={signIn} onSubmit={submit} className={`mfaAuth-emailForm flex flex-col gap-3 ${failure?'mfaAuth-emailForm-error':''}`}>
  {returnTo?<input type="hidden" name="returnTo" value={returnTo}/>:null}
    <AuthField label={t('email')} name="email" type="email" required autoComplete="email" placeholder={t('emailPlaceholder')}/>
    <AuthField label={t('password')} name="password" type="password" required autoComplete="current-password" placeholder={t('password')} labelAction={<Link href="/reset-password" className="mfaAuth-labelLink text-comment underline underline-offset-2">{t('forgotPassword')}</Link>}/>
    <div className="flex flex-col"><HCaptcha showNotice={false}/>{failure?<AuthErrorBanner>{authErrorText(t,failure)}</AuthErrorBanner>:null}<ActionButton type="submit" busyLabel={busyLabel} pending={pending}>{t('signIn')}</ActionButton></div>
  </form>;
}
