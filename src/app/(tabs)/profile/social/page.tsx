import {connection} from 'next/server';
import {redirect} from 'next/navigation';
import {getTranslations} from 'next-intl/server';
import Link from 'next/link';
import SocialSettings,{type SocialConnection} from '@/components/social/SocialSettings';
import {createClient} from '@/lib/supabase/server';
export default async function SocialSettingsPage(){
 await connection();const t=await getTranslations('social'),db=await createClient(),{data:{user}}=await db.auth.getUser();if(!user)redirect('/welcome');
 const profile=await db.from('profiles').select('handle,show_social,default_visibility').eq('id',user.id).single();
 const connections=await db.rpc('social_connections');if(profile.error||connections.error)throw Error(t('loadFailed'));
 // Persisted-setting changes remount local form state; follow refreshes retain it.
 return <main className="flex flex-col"><header className="flex min-h-top-safe items-center gap-4 px-screen-x"><Link href="/profile" className="flex min-h-tap items-center underline">{t('profile')}</Link><h1 className="text-title">{t('settingsTitle')}</h1></header><SocialSettings key={String(profile.data.show_social)+':'+profile.data.default_visibility} handle={profile.data.handle} showSocial={profile.data.show_social} defaultVisibility={profile.data.default_visibility} connections={connections.data as SocialConnection[]}/></main>;
}
