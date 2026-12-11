import {sharedReturnTo,withSharedReturn} from '@/lib/auth/shared-return';
import {HANDLE_MAX_LENGTH} from '@/lib/auth/handle';
import {getTranslations} from 'next-intl/server';
import {AuthShell} from '../_components/AuthShell';
import {Suspense} from 'react';
import {connection} from 'next/server';
import {chooseHandle} from '@/lib/auth/actions';
import {createClient} from '@/lib/supabase/server';
import {pendingHandle} from '@/lib/auth/pending-handle';
import {redirect} from 'next/navigation';
import {Button} from '@/components/ui/Button';
import {AuthField} from '../_components/AuthField';
import {AuthHeader,AuthErrorBanner,AuthBackRow} from '../_components/AuthPieces';

type Props={searchParams:Promise<{error?:string;handle?:string;returnTo?:string}>};
export default function ChooseHandlePage(props:Props){
  return <Suspense fallback={null}><ChooseHandleContent {...props}/></Suspense>;
}
async function ChooseHandleContent({searchParams}:Props){
 const t=await getTranslations('auth');
  await connection();
  const supabase=await createClient();
  const {data:{user},error:identityError}=await supabase.auth.getUser();
  const {error,handle:typedHandle,returnTo:target}=await searchParams;
  const returnTo=sharedReturnTo(target);
  if(identityError||!user)redirect(withSharedReturn('/welcome',returnTo));
  const handle=pendingHandle(typedHandle??user.user_metadata?.pending_handle);
  const handleError=error&&(error===t('takenHandle')||error===t('handleLength'))?error:undefined;
  return <AuthShell>
    <AuthBackRow href="/welcome">{t('welcome')}</AuthBackRow>
    <AuthHeader title={t('chooseHandle')} align="start"/>
    <form action={chooseHandle} className="flex flex-1 flex-col gap-4">
      {returnTo?<input type="hidden" name="returnTo" value={returnTo}/>:null}
      {error&&!handleError?<AuthErrorBanner>{error}</AuthErrorBanner>:null}
      <AuthField label={t('handle')} name="handle" type="text" defaultValue={handle} required maxLength={HANDLE_MAX_LENGTH} autoComplete="nickname" placeholder={t('handlePlaceholder')} help={t('handleHelp')} error={handleError}/>
      <Button type="submit">{t('continue')}</Button>
    </form>
  </AuthShell>;
}
