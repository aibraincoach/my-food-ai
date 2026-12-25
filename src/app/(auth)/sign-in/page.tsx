import {sharedReturnTo,withSharedReturn} from '@/lib/auth/shared-return';
import {authError} from '@/lib/auth/error-codes';
import LegalLinks, {InfoLinks} from '@/components/legal/LegalLinks';
import {HCaptchaNotice} from '@/components/HCaptcha';
import {getTranslations} from 'next-intl/server';
import Link from 'next/link';
import {Suspense} from 'react';
import {connection} from 'next/server';
import EmailSignInForm from '../_components/EmailSignInForm';
import {AuthShell} from '../_components/AuthShell';
import {AuthHeader,AuthBrand} from '../_components/AuthPieces';

type Props={searchParams:Promise<{error?:unknown;returnTo?:string}>};
export default function SignInPage(props:Props){
  return <Suspense fallback={null}><SignInContent {...props}/></Suspense>;
}
async function SignInContent({searchParams}:Props){
  const [t,social]=await Promise.all([getTranslations('auth'),getTranslations('social')]);
  await connection();
  const {error:failed,returnTo:target}=await searchParams;const error=authError(failed);const returnTo=sharedReturnTo(target);
  return <AuthShell emailFirst>
    <AuthBrand/>
    <AuthHeader title={t('signInWithEmail')} align="start"/>
    <EmailSignInForm key={error??''} error={error} returnTo={returnTo} busyLabel={social('loading')}/>
    <p className="mfaAuth-accountLink text-center text-comment">{t('newHere')} <Link href={withSharedReturn('/sign-up',returnTo)} className="inline-flex min-h-tap items-center font-semibold underline underline-offset-4">{t('createAnAccount')}</Link></p>
    <HCaptchaNotice/>
    <footer><LegalLinks/><InfoLinks/></footer>
  </AuthShell>;
}
