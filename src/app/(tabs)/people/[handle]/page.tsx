import {connection} from 'next/server';
import {redirect,notFound} from 'next/navigation';
import {createClient} from '@/lib/supabase/server';
import {readProfileCardPage,readSocialPerson} from '@/lib/social/read';
import {socialHandle} from '@/lib/social/visibility';
import PersonProfile from '@/components/social/PersonProfile';
import SocialHeader from '@/components/social/SocialHeader';
export default async function PersonPage({params}:{params:Promise<{handle:string}>}){
 await connection();const handle=socialHandle((await params).handle);if(!handle)notFound();const db=await createClient(),{data:{user}}=await db.auth.getUser();const signedIn=Boolean(user&&!user.is_anonymous);
 const person=await readSocialPerson(db,handle,signedIn);if(!person)notFound();if(person.follow_state==='self')redirect('/profile');
 const {cards,next}=await readProfileCardPage(db,person.handle,undefined,!signedIn);
 return <main><SocialHeader title="" back="/search?tab=people"/><PersonProfile key={person.handle+':'+person.follow_state+':'+user?.id} viewer={user?.id??null} person={person} signedIn={signedIn} cards={cards} next={next}/></main>;
}
