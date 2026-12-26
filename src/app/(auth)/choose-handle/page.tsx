import {sharedReturnTo,withSharedReturn} from '@/lib/auth/shared-return';
import {authError,authErrorText} from '@/lib/auth/error-codes';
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
import {SignOutButton} from '@/components/SignOutButton';
import {AuthHeader,AuthErrorBanner} from '../_components/AuthPieces';

type Props={searchParams:Promise<{error?:unknown;handle?:string;returnTo?:string;new?:string}>};
export default function ChooseHandlePage(props:Props){
  return <Suspense fallback={null}><ChooseHandleContent {...props}/></Suspense>;
}
async function ChooseHandleContent({searchParams}:Props){
 const t=await getTranslations('auth');
  await connection();
  const supabase=await createClient();
  const {data:{user},error:identityError}=await supabase.auth.getUser();
  const {error:failed,handle:typedHandle,returnTo:target,new:created}=await searchParams;
  const returnTo=sharedReturnTo(target);
  if(identityError||!user)redirect(withSharedReturn('/welcome',returnTo));
  const handle=pendingHandle(typedHandle??user.user_metadata?.pending_handle);
  const error=authError(failed),message=error&&authErrorText(t,error);
  const handleError=error==='takenHandle'||error==='handleLength'?message:undefined;
  return <AuthShell>
    <AuthHeader title={t('chooseHandle')} line={created==='1'?t('accountReady'):undefined}/>
    <form action={chooseHandle} className="flex flex-col gap-[14px]">
      {returnTo?<input type="hidden" name="returnTo" value={returnTo}/>:null}
      {created==='1'?<input type="hidden" name="new" value="1"/>:null}
      {message&&!handleError?<AuthErrorBanner>{message}</AuthErrorBanner>:null}
      <AuthField label={t('handle')} name="handle" type="text" defaultValue={handle} required maxLength={HANDLE_MAX_LENGTH} autoComplete="nickname" placeholder={t('handlePlaceholder')} help={handleError?undefined:t('handleHelp')} error={handleError}/>
      <Button type="submit" className="!rounded-[24px]">{t('continue')}</Button>
    </form>
    <div className="mt-[2px] flex flex-col items-center text-center">
      {user.email?<p className="phrases max-w-full text-[13px] leading-[1.5] text-muted">{t.rich('signedInAs',{email:user.email,b:chunks=><span data-signed-in-email className="[overflow-wrap:anywhere]">{chunks}</span>})}</p>:null}
      <SignOutButton entry/>
    </div>
  </AuthShell>;
}
