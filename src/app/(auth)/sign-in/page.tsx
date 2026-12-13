import {sharedReturnTo,withSharedReturn} from '@/lib/auth/shared-return';
import {APPROVE_PATH} from '@/lib/oauth/pending';
import {CHATGPT_NAME} from '@/lib/oauth/client';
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
  // Round 51: ChatGPT sent the person here; they come back to approve.
  const oauth=returnTo===APPROVE_PATH?await getTranslations('oauth'):null;
  return <AuthShell emailFirst>
    <AuthBrand/>
    <AuthHeader title={oauth?oauth('signInTitle',{client:CHATGPT_NAME}):t('signInWithEmail')} description={oauth?oauth('signInBack'):undefined} align="start"/>
    <EmailSignInForm error={error} returnTo={returnTo}/>
    <p className="mfaAuth-accountLink text-center text-comment">{t('newHere')} <Link href={withSharedReturn('/sign-up',returnTo)} className="inline-flex min-h-tap items-center font-semibold underline underline-offset-4">{t('createAnAccount')}</Link></p>
    <HCaptchaNotice/>
    <footer><LegalLinks/></footer>
  </AuthShell>;
}
