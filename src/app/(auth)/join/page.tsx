import {Suspense} from 'react';
import {redirect} from 'next/navigation';
import {getTranslations} from 'next-intl/server';
import {createClient} from '@/lib/supabase/server';
import {abortSignals} from '@/lib/cancellation';
import {AuthShell} from '../_components/AuthShell';
import {AuthBrand,AuthHeader,AuthErrorBanner} from '../_components/AuthPieces';
import {JoiningAgreement} from '@/components/legal/LegalLinks';
import AnonymousMealJoinForm from '@/components/social/AnonymousMealJoinForm';
export default function JoinPage({searchParams}:{searchParams:Promise<{error?:string}>}){
 return <Suspense fallback={null}><JoinContent searchParams={searchParams}/></Suspense>;
}
async function JoinContent({searchParams}:{searchParams:Promise<{error?:string}>}){
 const db=await createClient(abortSignals.timeout(8000));const {data:{user},error}=await db.auth.getUser();
 if(error||!user)redirect('/sign-in');
 const t=await getTranslations('auth'),params=await searchParams;
 return <AuthShell emailFirst><AuthBrand/><AuthHeader title={t('anonymousCreateAccount')} align="start"/>{params.error==='identity'?<AuthErrorBanner>{t('joinIdentity')}</AuthErrorBanner>:null}<AnonymousMealJoinForm/><JoiningAgreement/></AuthShell>;
}
