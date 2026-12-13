'use client';
import {useActionState} from 'react';
import {useTranslations} from 'next-intl';
import {joinAnonymous,type JoinState} from '@/lib/auth/join-actions';
import {HANDLE_MAX_LENGTH} from '@/lib/auth/handle';
import {AuthField} from '@/app/(auth)/_components/AuthField';
import {AuthErrorBanner} from '@/app/(auth)/_components/AuthPieces';
import {Button} from '@/components/ui/Button';
const initial:JoinState={error:null,notice:null,email:'',handle:'',handleError:null,revision:0};
/** Email links the existing guest; credentials retain verified recovery authority. */
export default function AnonymousMealJoinForm(){
 const t=useTranslations('auth'),[state,submit,pending]=useActionState(joinAnonymous,initial);
 return <form action={submit} className="flex flex-col gap-3">
  {state.error?<AuthErrorBanner>{state.error}</AuthErrorBanner>:null}
  {state.notice?<p role="status" className="text-detail">{state.notice}</p>:null}
  <p className="text-detail text-muted">{t('joinEmailFirst')}</p>
  <AuthField label={t('handle')} name="handle" required autoComplete="nickname" maxLength={HANDLE_MAX_LENGTH} defaultValue={state.handle} error={state.handleError??undefined}/>
  <AuthField label={t('email')} name="email" type="email" required autoComplete="email" defaultValue={state.email}/>
  <AuthField key={state.revision} label={t('password')} name="password" type="password" required autoComplete="new-password"/>
  <Button type="submit" disabled={pending}>{t('createAccount')}</Button>
 </form>;
}
