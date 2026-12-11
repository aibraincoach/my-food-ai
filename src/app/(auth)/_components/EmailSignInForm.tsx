import {getTranslations} from 'next-intl/server';
import Link from 'next/link';
import {signIn} from '@/lib/auth/actions';
import HCaptcha from '@/components/HCaptcha';
import {Button} from '@/components/ui/Button';
import {AuthField} from './AuthField';
import {AuthErrorBanner} from './AuthPieces';

export default async function EmailSignInForm({error,returnTo}:{error?:string;returnTo?:string|null}) {
  const t=await getTranslations('auth');
  return <form action={signIn} className={`mfaAuth-emailForm flex flex-col gap-3 ${error?'mfaAuth-emailForm-error':''}`}>
  {returnTo?<input type="hidden" name="returnTo" value={returnTo}/>:null}
    {error?<AuthErrorBanner>{error}</AuthErrorBanner>:null}
    <AuthField label={t('email')} name="email" type="email" required autoComplete="email" placeholder={t('emailPlaceholder')}/>
    <AuthField label={t('password')} name="password" type="password" required autoComplete="current-password" placeholder={t('password')} labelAction={<Link href="/reset-password" className="mfaAuth-labelLink text-comment underline underline-offset-2">{t('forgotPassword')}</Link>}/>
    <div className="flex flex-col"><HCaptcha showNotice={false}/><Button type="submit">{t('signIn')}</Button></div>
  </form>;
}
