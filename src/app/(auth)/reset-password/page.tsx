import {authError,authErrorText} from '@/lib/auth/error-codes';
import {HCaptchaNotice} from '@/components/HCaptcha';
import {getTranslations} from 'next-intl/server';
import {AuthShell} from '../_components/AuthShell';
import {Suspense} from 'react';
import {connection} from 'next/server';
import {requestPasswordReset} from '@/lib/auth/password-reset';
import {Button} from '@/components/ui/Button';
import HCaptcha from '@/components/HCaptcha';
import Link from 'next/link';
import {ResetSent} from '../_components/ResetSent';
import {ResetEmailField} from '../_components/ResetEmailField';
import {AuthBackRow,AuthHeader,AuthErrorBanner} from '../_components/AuthPieces';

type Props={searchParams:Promise<{error?:unknown;sent?:string;edit?:string}>};
export default function ResetPasswordPage(props:Props){
  return <Suspense fallback={null}><ResetPasswordContent {...props}/></Suspense>;
}
async function ResetPasswordContent({searchParams}:Props){
 const t=await getTranslations('auth');
  await connection();
  const {error:failed,sent,edit}=await searchParams;const error=authError(failed),message=error&&authErrorText(t,error);
 const inField=error==='enterEmail'||error==='validEmail';
  return <AuthShell>
    <AuthBackRow href="/sign-in">{t('signIn')}</AuthBackRow>
    <AuthHeader title={sent==='1'?t('checkEmail'):t('resetPassword')}/>
    {sent==='1'?<><ResetSent/><Link href="/reset-password?edit=1" className="mfaAuth-link self-start !text-[14px] !font-bold">{t('anotherEmail')}</Link></>:<form action={requestPasswordReset} noValidate className="flex flex-col gap-[14px]">
      {message&&!inField?<AuthErrorBanner>{message}</AuthErrorBanner>:null}
      <ResetEmailField label={t('email')} name="email" type="email" required autoComplete="email" placeholder={t('emailPlaceholder')} focused={edit==='1'||inField} error={inField?message:undefined}/>
      <HCaptcha showNotice={false}/>
      <Button type="submit" className="!rounded-[24px]">{t('sendReset')}</Button>
    </form>}
    <HCaptchaNotice/>
  </AuthShell>;
}
