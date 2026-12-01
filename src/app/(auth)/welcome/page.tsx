import {HCaptchaNotice} from '@/components/HCaptcha';
import {getTranslations} from 'next-intl/server';
import Link from 'next/link';
import {Suspense} from 'react';
import {connection} from 'next/server';
import AuthProviders from '@/components/AuthProviders';
import EmailSignInForm from '../_components/EmailSignInForm';
import {AuthShell} from '../_components/AuthShell';
import {BrandMark} from '@/components/BrandMark';
import {AuthHeader} from '../_components/AuthPieces';

type Props={searchParams:Promise<{error?:string}>};
export default function WelcomePage(props:Props){
  return <Suspense fallback={null}><WelcomeContent {...props}/></Suspense>;
}
async function WelcomeContent({searchParams}:Props){
  const t=await getTranslations('auth');
  await connection();
  const {error}=await searchParams;
  return <AuthShell emailFirst>
    <div className="mfaAuth-mobileBrand"><BrandMark size={28}/><span>My Food AI</span></div>
    <AuthHeader title={t('signInWithEmail')} align="start"/>
    <EmailSignInForm error={error}/>
    <p className="mfaAuth-accountLink text-center text-comment">{t('newHere')} <Link href="/sign-up" className="inline-flex min-h-tap items-center font-semibold underline underline-offset-4">{t('createAnAccount')}</Link></p>
    <AuthProviders/>
    <HCaptchaNotice/>
  </AuthShell>;
}
