import {cookies} from 'next/headers';
import {logCode} from '@/lib/oauth/log-code';
import {redirect} from 'next/navigation';
import {connection} from 'next/server';
import {getTranslations} from 'next-intl/server';
import {createClient} from '@/lib/supabase/server';
import {checkAuthorizeRequest} from '@/lib/oauth/service';
import {PENDING_COOKIE,readPendingQuery} from '@/lib/oauth/pending';
import {CHATGPT_HOME,CHATGPT_NAME,OAUTH_MARKS} from '@/lib/oauth/client';
import {hasLiveConnection} from '@/lib/oauth/connection';
import {withSharedReturn} from '@/lib/auth/shared-return';
import {AuthShell} from '../../_components/AuthShell';
import {AuthBrand} from '../../_components/AuthPieces';
import {ApproveForm,type ApproveWords} from './ApproveForm';
import {OAuthResult} from './OAuthResult';

const APPROVE='/oauth/approve';
function ClientBadge(){return <div className="flex justify-center"><span aria-hidden="true" className="flex size-14 items-center justify-center rounded-full bg-field text-[12px] font-semibold ring-1 ring-line ring-inset">{OAUTH_MARKS.badge}</span></div>;}

/** Round 51: sign in (elsewhere), approve, result. Board: state/design/round51. */
export default async function ApprovePage(){
  await connection();
  const [t,ta,store]=await Promise.all([getTranslations('oauth'),getTranslations('agents'),cookies()]);
  const pending=readPendingQuery(store.get(PENDING_COOKIE)?.value);
  const check=pending?await checkAuthorizeRequest(pending):null;
  const client=check?.ok?check.request.client.clientName:CHATGPT_NAME;
  const words:ApproveWords={approve:t('approve'),cancel:ta('cancel'),failed:t('failed'),approvedTitle:t('approvedTitle',{client}),revokeUnderAgents:t('revokeUnderAgents'),
    returnTo:t('returnTo',{client}),cancelledTitle:t('cancelledTitle'),cancelledBody:t('cancelledBody',{client}),backTo:t('backTo',{client}),
    invalidTitle:t('invalidTitle'),invalidBody:t('invalidBody',{client})};
  const shell=(body:React.ReactNode)=><AuthShell><AuthBrand/><div className="h-2"/>{body}</AuthShell>;
  // chatgpt.com unreachable or the fetch cap: the request is kept, so a retry can work.
  if(check&&!check.ok&&check.error==='temporarily_unavailable')return shell(<OAuthResult mark={OAUTH_MARKS.pending} title={t('unavailableTitle',{client})} body={t('unavailableBody')} href={APPROVE} link={t('tryAgain')}/>);
  if(!check?.ok)return shell(<OAuthResult mark={OAUTH_MARKS.invalid} title={words.invalidTitle} body={words.invalidBody} href={check&&!check.ok&&check.redirect?check.redirect:CHATGPT_HOME} link={words.backTo}/>);
  const db=await createClient();
  const {data:{user}}=await db.auth.getUser();
  if(!user)redirect(withSharedReturn('/sign-in',APPROVE));
  if(user.is_anonymous!==false)return shell(<OAuthResult mark={OAUTH_MARKS.cancelled} title={t('guestTitle',{client})} body={t('guestBody')} href={withSharedReturn('/sign-up',APPROVE)} link={t('guestTitle',{client})}/>);
  const {data:profile}=await db.from('profiles').select('handle').eq('id',user.id).maybeSingle();
  const already=await hasLiveConnection(user.id,check.request.client.clientId).catch(error=>{console.error('OAuth connection check failed:',logCode(error));return false;});
  return shell(<ApproveForm words={words} approveLabel={already?t('reconnect',{client}):undefined}>
    <ClientBadge/>
    <h1 className="text-center text-[22px] font-semibold">{already?t('alreadyTitle',{client}):t('title',{client})}</h1>
    {profile?.handle?<p className="text-center text-[13px] text-muted">{t('signedInAs',{handle:profile.handle})}</p>:null}
    {already?<p className="text-center text-comment text-muted">{t('revokeUnderAgents')}</p>:<>
      <p className="mt-1.5 text-[13px] text-muted">{t('canDo',{client})}</p>
      <ul className="flex flex-col">
        <li className="flex gap-2.5 py-1.5 text-[14px] leading-[1.4]"><span aria-hidden="true" className="text-success">{OAUTH_MARKS.can}</span><span>{ta('canRead')}</span></li>
        <li className="flex gap-2.5 py-1.5 text-[14px] leading-[1.4]"><span aria-hidden="true" className="text-success">{OAUTH_MARKS.can}</span><span>{ta('canPost')}</span></li>
        <li className="flex gap-2.5 py-1.5 text-[14px] leading-[1.4]"><span aria-hidden="true" className="text-muted">{OAUTH_MARKS.cannot}</span><span>{ta('cannotAccount')}</span></li>
      </ul>
      <p className="text-[13px] text-muted">{t('revokeAnyTime')}</p>
    </>}
  </ApproveForm>);
}
