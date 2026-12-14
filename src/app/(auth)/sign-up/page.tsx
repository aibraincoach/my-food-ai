import {sharedReturnTo,withSharedReturn} from '@/lib/auth/shared-return';
import {JoiningAgreement} from '@/components/legal/LegalLinks';
import {HCaptchaNotice} from '@/components/HCaptcha';
import {getTranslations} from 'next-intl/server';
import {AuthShell} from '../_components/AuthShell';
import Link from "next/link";
import {Suspense} from "react";
import {connection} from "next/server";
import SignUpForm from "../_components/SignUpForm";
import {AuthBrand} from "../_components/AuthPieces";

type Props={searchParams:Promise<{returnTo?:string}>};
export default function SignUpPage(props:Props){
  return <Suspense fallback={null}><SignUpContent {...props}/></Suspense>;
}
async function SignUpContent({searchParams}:Props){
 const returnTo=sharedReturnTo((await searchParams).returnTo);
 const [t,social]=await Promise.all([getTranslations('auth'),getTranslations('social')]);
  await connection();
  return <AuthShell emailFirst>
    <AuthBrand/>
    <SignUpForm returnTo={returnTo} busyLabel={social('loading')}
      accountLink={<p className="mfaAuth-accountLink text-center text-comment">{t('haveAccount')} <Link href={withSharedReturn('/sign-in',returnTo)} className="inline-flex min-h-tap items-center font-semibold underline underline-offset-4">{t('signIn')}</Link></p>}
      notices={<footer className="flex flex-col gap-1"><HCaptchaNotice/><JoiningAgreement/></footer>}/>
  </AuthShell>;
}
