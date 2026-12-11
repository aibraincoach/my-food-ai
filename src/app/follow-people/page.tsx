import {Suspense} from 'react';
import {redirect} from 'next/navigation';
import {connection} from 'next/server';
import {getTranslations} from 'next-intl/server';
import {abortSignals} from '@/lib/cancellation';
import {sharedReturnTo} from '@/lib/auth/shared-return';
import {createClient} from '@/lib/supabase/server';
import {readAttributedSharer} from '@/lib/sharing/attribution-server';
import {readFollowSuggestions} from '@/lib/social/public-feed';
import {onboardingPeople} from '@/lib/social/follow-onboarding';
import CaptureMessages from '@/components/i18n/CaptureMessages';
import FollowPeople from '@/components/social/FollowPeople';
type Props={searchParams:Promise<{returnTo?:string}>};
export default function FollowPeoplePage(props:Props){return <Suspense fallback={null}><Loaded {...props}/></Suspense>;}
async function readOnboarding(searchParams:Props['searchParams']){const budget=abortSignals.scope([],8000);try{
 const db=await createClient(budget.signal),{data:{user},error}=await db.auth.getUser();if(error||!user||user.is_anonymous)redirect('/welcome');
 const target=sharedReturnTo((await searchParams).returnTo)??'/';
 const [publicPeople,sharer]=await Promise.all([readFollowSuggestions(db),readAttributedSharer(user.id,budget.signal)]);
 return {people:onboardingPeople(publicPeople,sharer),target};
 }finally{budget.dispose();}}
async function Loaded({searchParams}:Props){await connection();let result:Awaited<ReturnType<typeof readOnboarding>>|null;
 try{result=await readOnboarding(searchParams);}catch(error){if(error&&typeof error==='object'&&'digest'in error)throw error;result=null;}
 if(!result){const t=await getTranslations('social');return <p role="alert" className="p-screen-x">{t('loadFailed')}</p>;}
 return <CaptureMessages><FollowPeople people={result.people} destination={result.target}/></CaptureMessages>;
}
