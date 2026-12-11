import {sharedReturnTo,withSharedReturn} from '@/lib/auth/shared-return';
import {JoiningAgreement} from '@/components/legal/LegalLinks';
import {HCaptchaNotice} from '@/components/HCaptcha';
import {getTranslations} from 'next-intl/server';
import {AuthShell} from '../_components/AuthShell';
import Link from "next/link";
import {Suspense} from "react";
import {connection} from "next/server";
import SignUpForm from "../_components/SignUpForm";
import {AuthHeader,AuthBrand} from "../_components/AuthPieces";

type Props={searchParams:Promise<{returnTo?:string}>};
export default function SignUpPage(props:Props){
  return <Suspense fallback={null}><SignUpContent {...props}/></Suspense>;
}
async function SignUpContent({searchParams}:Props){
 const returnTo=sharedReturnTo((await searchParams).returnTo);
 const t=await getTranslations('auth');
  await connection();
  return <AuthShell emailFirst>
    <AuthBrand/>
    <AuthHeader title={t('createYourAccount')} align="start"/>
    <SignUpForm returnTo={returnTo}/>
    <JoiningAgreement/>
    <p className="mfaAuth-accountLink text-center text-comment">{t('haveAccount')} <Link href={withSharedReturn('/sign-in',returnTo)} className="inline-flex min-h-tap items-center font-semibold underline underline-offset-4">{t('signIn')}</Link></p>
    <HCaptchaNotice/>
  </AuthShell>;
}
