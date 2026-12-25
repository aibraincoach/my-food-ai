import {authError,authErrorText} from '@/lib/auth/error-codes';
import {HCaptchaNotice} from '@/components/HCaptcha';
import {getTranslations} from 'next-intl/server';
import {AuthShell} from '../_components/AuthShell';
import {Suspense} from 'react';
import {connection} from 'next/server';
import {requestPasswordReset} from '@/lib/auth/password-reset';
import {Button} from '@/components/ui/Button';
import HCaptcha from '@/components/HCaptcha';
import {ResetEmailField} from '../_components/ResetEmailField';
import {AuthBackRow,AuthHeader,AuthErrorBanner} from '../_components/AuthPieces';

type Props={searchParams:Promise<{error?:unknown;sent?:string}>};
export default function ResetPasswordPage(props:Props){
  return <Suspense fallback={null}><ResetPasswordContent {...props}/></Suspense>;
}
async function ResetPasswordContent({searchParams}:Props){
 const t=await getTranslations('auth');
  await connection();
  const {error:failed,sent}=await searchParams;const error=authError(failed);
  return <AuthShell>
    <AuthBackRow href="/sign-in">{t('signIn')}</AuthBackRow>
    <AuthHeader title={sent==='1'?t('checkEmail'):t('resetPassword')}/>
    {sent==='1'?<p className="text-body">{t('resetSent')}</p>:<form action={requestPasswordReset} className="flex flex-col gap-[14px]">
      {error?<AuthErrorBanner>{authErrorText(t,error)}</AuthErrorBanner>:null}
      <ResetEmailField label={t('email')} name="email" type="email" required autoComplete="email" placeholder={t('emailPlaceholder')}/>
      <HCaptcha showNotice={false}/>
      <Button type="submit" className="!rounded-[24px]">{t('sendReset')}</Button>
    </form>}
    <HCaptchaNotice/>
  </AuthShell>;
}
