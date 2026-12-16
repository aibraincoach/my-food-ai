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
 const db=await createClient(),{data:{user}}=await db.auth.getUser();if(!user)redirect('/welcome');const t=await getTranslations('social');
 const person=await readSocialPerson(db,handle);
 if(!person){
  const previous=await db.rpc('resolve_previous_handle',{p_handle:handle});
  if(previous.error)throw Error('Person could not be read.');
  if(typeof previous.data==='string'&&previous.data)redirect('/people/'+encodeURIComponent(previous.data)+'/'+list);
  notFound();
 }
 if(!['self','accepted'].includes(person.follow_state??''))notFound();
 const {data,error}=await db.rpc('social_lists',{p_handle:person.handle});if(error)throw Error(t('loadFailed'));
 return <main><SocialHeader title={t(list==='followers'?'followers':'following')} back={person.follow_state==='self'?'/profile':'/people/'+encodeURIComponent(person.handle)}/><ConnectionList people={(data??[]).filter((row:{direction:string})=>row.direction===list)} canRemove={person.follow_state==='self'&&list==='followers'}/></main>;
}
