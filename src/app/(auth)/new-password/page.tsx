import {abortSignals} from '@/lib/cancellation';
import {authError,authErrorText} from '@/lib/auth/error-codes';
import {getTranslations} from 'next-intl/server';
import {AuthShell} from '../_components/AuthShell';
import Link from 'next/link';
import {Suspense} from 'react';
import {connection} from 'next/server';
import {createClient} from '@/lib/supabase/server';
import {recoverySession} from '@/lib/auth/recovery-session';
import {updatePassword} from '@/lib/auth/password-reset';
import {SavePasswordButton} from '../_components/SavePasswordButton';
import {AuthField} from '../_components/AuthField';
import {AuthBackRow,AuthHeader,AuthErrorBanner} from '../_components/AuthPieces';

type Props={searchParams:Promise<{error?:unknown}>};
export default function NewPasswordPage(props:Props){
  return <Suspense fallback={null}><NewPasswordContent {...props}/></Suspense>;
}
async function NewPasswordContent({searchParams}:Props){
 const t=await getTranslations('auth');
  await connection();
  const error=authError((await searchParams).error),message=error&&authErrorText(t,error);
  const inField=error==='passwordLength'||error==='weakPassword';
  const supabase=await createClient(abortSignals.timeout(8000));
  const {data:{user},error:identityError}=await supabase.auth.getUser();
  const {data:claimsData,error:claimsError}=await supabase.auth.getClaims();
  const validRecovery=user&&!identityError&&!claimsError&&recoverySession(claimsData?.claims);
  return <AuthShell>
    <AuthBackRow href="/sign-in">{t('signIn')}</AuthBackRow>
    <AuthHeader title={t(validRecovery?'choosePassword':'resetPassword')}/>
    {!validRecovery?<>
      <AuthErrorBanner>{t('resetLinkOld')}</AuthErrorBanner>
      <Link href="/reset-password" className="flex h-12 items-center justify-center rounded-[24px] bg-text px-4 text-[15px] font-semibold text-surface">{t('requestLink')}</Link>
    </>:<form action={updatePassword} noValidate className="flex flex-col gap-[14px]">
      {message&&!inField?<AuthErrorBanner>{message}</AuthErrorBanner>:null}
      <AuthField label={t('password')} name="password" type="password" required minLength={8} autoComplete="new-password" placeholder={t('password')} help={inField?undefined:t('passwordRule')} error={inField?message:undefined}/>
      <SavePasswordButton>{t('savePassword')}</SavePasswordButton>
    </form>}
  </AuthShell>;
}
