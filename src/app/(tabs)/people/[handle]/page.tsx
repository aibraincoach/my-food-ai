import {withSharedReturn} from '@/lib/auth/shared-return';
import {getTranslations} from 'next-intl/server';
import {connection} from 'next/server';
import {redirect,notFound} from 'next/navigation';
import {createClient} from '@/lib/supabase/server';
import {readSocialCards,readSocialPerson} from '@/lib/social/read';
import {encodeFeedCursor} from '@/lib/posts/feed-cursor';
import {socialHandle} from '@/lib/social/visibility';
import PersonProfile from '@/components/social/PersonProfile';
import SocialHeader from '@/components/social/SocialHeader';
export default async function PersonPage({params}:{params:Promise<{handle:string}>}){
 await connection();const handle=socialHandle((await params).handle);if(!handle)notFound();const db=await createClient(),{data:{user}}=await db.auth.getUser();if(!user)redirect(withSharedReturn('/welcome','/people/'+encodeURIComponent(handle)));
 const t=await getTranslations('social');const person=await readSocialPerson(db,handle);if(!person)notFound();if(person.follow_state==='self')redirect('/profile');
 const rows=person.follow_state==='accepted'?await readSocialCards(db,{authorHandle:person.handle,limit:21}):[],cards=rows.slice(0,20),last=cards.at(-1),next=rows.length>20&&last?encodeFeedCursor({id:last.id,eaten_at:last.eaten_at}):null;
 return <main><SocialHeader title="" back="/search?tab=people"/><PersonProfile key={person.handle+':'+person.follow_state} person={person} cards={cards} next={next}/></main>;
}
