import {connection} from 'next/server';
import {redirect,notFound} from 'next/navigation';
import {getTranslations} from 'next-intl/server';
import Link from 'next/link';
import {createClient} from '@/lib/supabase/server';
import {isUuid} from '@/lib/posts/items';
import {readSocialCards} from '@/lib/social/read';
import {socialCardPost} from '@/lib/social/card';
import PostCard from '@/components/PostCard';
export default async function SharedMealPage({params}:{params:Promise<{id:string}>}){
 await connection();const t=await getTranslations('social'),db=await createClient(),{data:{user}}=await db.auth.getUser();if(!user)redirect('/welcome');
 const {id}=await params;if(!isUuid(id))notFound();const [card]=await readSocialCards(db,{postId:id,limit:1});if(!card)notFound();
 return <main className="flex flex-col"><header className="flex min-h-top-safe items-center gap-4 px-screen-x"><Link href="/social" className="flex min-h-tap items-center underline">{t('feedTitle')}</Link><h1 className="text-title">{t('sharedMeal')}</h1></header><PostCard post={socialCardPost(card)} showDate/></main>;
}
