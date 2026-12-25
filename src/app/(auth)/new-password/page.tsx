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
import {Button} from '@/components/ui/Button';
import {AuthField} from '../_components/AuthField';
import {AuthBackRow,AuthHeader,AuthErrorBanner} from '../_components/AuthPieces';

type Props={searchParams:Promise<{error?:unknown}>};
export default function NewPasswordPage(props:Props){
  return <Suspense fallback={null}><NewPasswordContent {...props}/></Suspense>;
}
async function NewPasswordContent({searchParams}:Props){
 const t=await getTranslations('auth');
  await connection();
  const error=authError((await searchParams).error);
  const supabase=await createClient(abortSignals.timeout(8000));
  const {data:{user},error:identityError}=await supabase.auth.getUser();
  const {data:claimsData,error:claimsError}=await supabase.auth.getClaims();
  const validRecovery=user&&!identityError&&!claimsError&&recoverySession(claimsData?.claims);
  return <AuthShell>
    <AuthBackRow href="/sign-in">{t('signIn')}</AuthBackRow>
    <AuthHeader title={t('choosePassword')}/>
    {!validRecovery?<>
      <AuthErrorBanner>{t('invalidReset')}</AuthErrorBanner>
      <Link href="/reset-password" className="inline-flex min-h-tap items-center text-body underline">{t('requestLink')}</Link>
    </>:<form action={updatePassword} className="flex flex-col gap-[14px]">
      {error?<AuthErrorBanner>{authErrorText(t,error)}</AuthErrorBanner>:null}
      <AuthField label={t('password')} name="password" type="password" required minLength={8} autoComplete="new-password" placeholder={t('password')}/>
      <Button type="submit" className="!rounded-[24px]">{t('savePassword')}</Button>
    </form>}
  </AuthShell>;
}
