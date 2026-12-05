import {connection} from 'next/server';
import {redirect} from 'next/navigation';
import {getTranslations} from 'next-intl/server';
import {createClient} from '@/lib/supabase/server';
import FollowRequests from '@/components/social/FollowRequests';
import SocialHeader from '@/components/social/SocialHeader';
import type {SocialConnection} from '@/components/social/SocialSettings';
export default async function FollowRequestsPage(){
 await connection();const db=await createClient(),{data:{user}}=await db.auth.getUser();if(!user)redirect('/welcome');
 const t=await getTranslations('social'),result=await db.rpc('social_connections');if(result.error)throw Error(t('loadFailed'));
 return <main><SocialHeader title={t('requests')} back="/notifications"/><FollowRequests connections={result.data as SocialConnection[]}/></main>;
}
