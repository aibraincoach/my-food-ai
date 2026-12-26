import {connection} from 'next/server';
import {redirect,notFound} from 'next/navigation';
import {getTranslations} from 'next-intl/server';
import {createClient} from '@/lib/supabase/server';
import {readSocialPerson} from '@/lib/social/read';
import {socialHandle} from '@/lib/social/visibility';
import SocialHeader from '@/components/social/SocialHeader';
import ConnectionList from '@/components/social/ConnectionList';
export default async function ConnectionsPage({params}:{params:Promise<{handle:string;list:string}>}){
 await connection();const{handle:raw,list}=await params,handle=socialHandle(raw);if(!handle||!['followers','following'].includes(list))notFound();
 const db=await createClient(),{data:{user}}=await db.auth.getUser();if(!user)redirect('/welcome');const t=await getTranslations('social'),person=await readSocialPerson(db,handle);if(!person||!['self','accepted'].includes(person.follow_state??''))notFound();
 const {data,error}=await db.rpc('social_lists',{p_handle:person.handle});if(error)throw Error(t('loadFailed'));
 return <main><SocialHeader title={t(list==='followers'?'followers':'following')} back={person.follow_state==='self'?'/profile':'/people/'+encodeURIComponent(person.handle)}/><ConnectionList key={user.id} viewer={user.id} people={(data??[]).filter((row:{direction:string})=>row.direction===list)} own={person.follow_state==='self'&&list==='followers'}/></main>;
}
