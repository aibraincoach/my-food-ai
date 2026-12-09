import {connection} from 'next/server';
import Link from 'next/link';
import {getLocale,getTranslations} from 'next-intl/server';
import {createClient} from '@/lib/supabase/server';
import {abortSignals} from '@/lib/cancellation';
import {readPublicFeed} from '@/lib/social/public-feed';
import CaptureMessages from '@/components/i18n/CaptureMessages';
import LegalLinks from '@/components/legal/LegalLinks';
import {BrandMark} from '@/components/BrandMark';
import {APP_NAME} from '@/lib/brand';
import PublicFeed from './PublicFeed';
export default async function PublicFrontPage(){
 await connection();const [t,locale]=await Promise.all([getTranslations('feed'),getLocale()]);
 let page;try{page=await readPublicFeed(await createClient(abortSignals.timeout(8000)));}catch{page=null;}
 return <CaptureMessages><main className="mx-auto flex min-h-dvh w-full max-w-phone flex-col bg-surface desktop:max-w-[640px]">
  <header className="sticky top-0 z-20 flex min-h-top-safe items-center justify-between gap-3 bg-surface px-screen-x"><span className="flex items-center gap-2.5"><BrandMark size={28}/><span className="text-[16px] font-semibold">{APP_NAME}</span></span><Link href={'/sign-up?lang='+locale} className="flex min-h-tap shrink-0 items-center justify-center rounded-field bg-text px-4 text-detail font-semibold text-surface">{t('publicGetStarted')}</Link></header>
  <h1 className="px-screen-x pt-3 text-title">{t('publicTitle')}</h1>
  {page?<PublicFeed initial={page}/>:<p role="alert" className="p-screen-x text-detail text-muted">{t('loadFailed')}</p>}
  <footer><LegalLinks/></footer>
 </main></CaptureMessages>;
}
