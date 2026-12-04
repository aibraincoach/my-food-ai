import {connection} from 'next/server';
import {redirect} from 'next/navigation';
import {getTranslations} from 'next-intl/server';
import {createHash} from 'node:crypto';
import Link from 'next/link';
import {createClient} from '@/lib/supabase/server';
import {readSocialCards} from '@/lib/social/read';
import {encodeFeedCursor} from '@/lib/posts/feed-cursor';
import SocialFeed from '@/components/social/SocialFeed';
export default async function SocialPage(){
 await connection();const t=await getTranslations('social'),db=await createClient(),{data:{user}}=await db.auth.getUser();if(!user)redirect('/welcome');
 const rows=await readSocialCards(db,{limit:21}),cards=rows.slice(0,20),last=cards.at(-1),next=rows.length>20&&last?encodeFeedCursor({id:last.id,eaten_at:last.eaten_at}):null;
 // A server refresh after follow/visibility changes replaces the page snapshot.
 const key=createHash('sha256').update(JSON.stringify({cards,next})).digest('hex');
 return <main className="flex flex-col"><header className="flex min-h-top-safe items-center gap-4 px-screen-x"><h1 className="min-w-0 flex-1 text-title">{t('feedTitle')}</h1><Link href="/profile/social" className="flex min-h-tap items-center underline">{t('settings')}</Link></header><SocialFeed key={key} initial={cards} next={next}/></main>;
}
