import AboutExplanation from '@/components/AboutExplanation';
import LegalLinks from '@/components/legal/LegalLinks';
import {getTranslations} from 'next-intl/server';
import {connection} from 'next/server';
import {redirect} from 'next/navigation';
import Link from 'next/link';
import {createClient} from '@/lib/supabase/server';
import {verifiedUserId} from '@/lib/auth/verified-user';
import MealGrid from '@/components/MealGrid';
import {getProfilePreview} from '@/lib/posts/grid';
// A judge's page: what the app does, which models run, and where the judge's
// own meals are. It names no other account's data; every read in the app runs
// under row-level security, so an account sees its own meals only.
export default async function AboutPage(){
 const t=await getTranslations('about');

 await connection();const db=await createClient();const verified=await verifiedUserId();const user=verified?{id:verified}:(await db.auth.getUser()).data.user;if(!user)redirect('/welcome');
 const posts=await getProfilePreview(db,user.id);
 return <main className="mx-auto w-full max-w-phone px-inset py-6 text-text">
  <Link href="/profile" className="inline-flex min-h-tap items-center text-detail">{t('back')}</Link>
  <AboutExplanation/>
  <h2 className="mt-6 text-sheet-title">{t('mealsTitle')}</h2>
  {posts.length?<MealGrid posts={posts} complete={false}/>:<p data-lists-all className="mt-2 text-detail text-muted">{t('empty')}</p>}
  <div className="mt-6 flex flex-col gap-2"><Link href="/" className="flex min-h-tap items-center text-body font-semibold">{t('photoLink')}</Link></div>
  <footer className="mt-6 border-t border-hairline"><LegalLinks/></footer>
 </main>;
}
