import {sharedReturnTo,withSharedReturn} from '@/lib/auth/shared-return';
import {oauthAuthHeading} from '@/lib/oauth/auth-heading';
import LegalLinks from '@/components/legal/LegalLinks';
import {HCaptchaNotice} from '@/components/HCaptcha';
import {getTranslations} from 'next-intl/server';
import Link from 'next/link';
import {Suspense} from 'react';
import {connection} from 'next/server';
import EmailSignInForm from '../_components/EmailSignInForm';
import {AuthShell} from '../_components/AuthShell';
import {AuthHeader,AuthBrand} from '../_components/AuthPieces';

type Props={searchParams:Promise<{error?:string;returnTo?:string}>};
export default function SignInPage(props:Props){
  return <Suspense fallback={null}><SignInContent {...props}/></Suspense>;
}
async function SignInContent({searchParams}:Props){
  const t=await getTranslations('auth');
  await connection();
  const {error,returnTo:target}=await searchParams;const returnTo=sharedReturnTo(target);
  const oauth=await oauthAuthHeading(returnTo,'signIn');
  return <AuthShell emailFirst>
    <AuthBrand/>
    <AuthHeader title={oauth?.title??t('signInWithEmail')} description={oauth?.description} align="start"/>
    <EmailSignInForm error={error} returnTo={returnTo}/>
    <p className="mfaAuth-accountLink text-center text-comment">{t('newHere')} <Link href={withSharedReturn('/sign-up',returnTo)} className="inline-flex min-h-tap items-center font-semibold underline underline-offset-4">{t('createAnAccount')}</Link></p>
    <HCaptchaNotice/>
    <footer><LegalLinks/></footer>
  </AuthShell>;
}
