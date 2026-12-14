import {HCaptchaNotice} from '@/components/HCaptcha';
import {getTranslations} from 'next-intl/server';
import {AuthShell} from '../_components/AuthShell';
import {Suspense} from 'react';
import {connection} from 'next/server';
import {requestPasswordReset} from '@/lib/auth/password-reset';
import {Button} from '@/components/ui/Button';
import HCaptcha from '@/components/HCaptcha';
import {AuthField} from '../_components/AuthField';
import {AuthBackRow,AuthBrand,AuthHeader,AuthErrorBanner} from '../_components/AuthPieces';

type Props={searchParams:Promise<{error?:string;sent?:string}>};
export default function ResetPasswordPage(props:Props){
  return <Suspense fallback={null}><ResetPasswordContent {...props}/></Suspense>;
}
async function ResetPasswordContent({searchParams}:Props){
 const t=await getTranslations('auth');
  await connection();
  const {error,sent}=await searchParams;
  return <AuthShell emailFirst>
    {/* Kept from main, not on the Round 42 frame: a home-screen app has no browser back. */}
    <AuthBackRow href="/sign-in">{t('signIn')}</AuthBackRow>
    <AuthBrand/>
    <AuthHeader title={sent==='1'?t('checkEmail'):t('resetPassword')} align="start"/>
    {sent==='1'?<p className="text-body">{t('resetSent')}</p>:<form action={requestPasswordReset} className="flex flex-1 flex-col gap-4">
      <AuthField label={t('email')} name="email" type="email" required autoComplete="email" placeholder={t('emailPlaceholder')}/>
      <HCaptcha showNotice={false}/>
      {error?<AuthErrorBanner>{error}</AuthErrorBanner>:null}
      <Button type="submit">{t('sendReset')}</Button>
    </form>}
    <HCaptchaNotice/>
  </AuthShell>;
}
