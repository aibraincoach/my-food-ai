'use client';
import {useTranslations} from 'next-intl';
import {HANDLE_MAX_LENGTH} from '@/lib/auth/handle';

import {startTransition,useActionState} from 'react';
import {signUp,type SignUpState} from '@/lib/auth/actions';
import HCaptcha from '@/components/HCaptcha';
import {Button} from '@/components/ui/Button';
import {AuthField} from './AuthField';
import {AuthErrorBanner} from './AuthPieces';
const initial:SignUpState={error:null,email:'',handle:'',handleError:null};
export default function SignUpForm({returnTo}:{returnTo?:string|null}){
 const t=useTranslations('auth');
 const [state,submit,pending]=useActionState(signUp,initial);
 return <form method="post" onSubmit={event=>{event.preventDefault();if(pending)return;const data=new FormData(event.currentTarget);startTransition(()=>submit(data));}} className="flex flex-col gap-3">
  {returnTo?<input type="hidden" name="returnTo" value={returnTo}/>:null}
  {state.error?<AuthErrorBanner>{state.error}</AuthErrorBanner>:null}
  <AuthField label={t('email')} name="email" type="email" required autoComplete="email" placeholder={t('emailPlaceholder')} defaultValue={state.email}/>
  <AuthField label={t('handle')} name="handle" type="text" required autoComplete="nickname" maxLength={HANDLE_MAX_LENGTH} placeholder={t('handlePlaceholder')} defaultValue={state.handle} help={t('handleHelp')} error={state.handleError??undefined}/>
  <AuthField label={t('password')} name="password" type="password" required autoComplete="new-password" placeholder={t('password')}/>
  <div className="flex flex-col"><HCaptcha showNotice={false}/><Button type="submit" disabled={pending}>{t('createAccount')}</Button></div>
 </form>;
}
