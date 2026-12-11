import {withSharedReturn} from '@/lib/auth/shared-return';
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
export default async function PublicFrontPage({returnTo}:{returnTo?:string|null}={}){
 await connection();const [t,ta,locale]=await Promise.all([getTranslations('feed'),getTranslations('auth'),getLocale()]);
 let page;try{page=await readPublicFeed(await createClient(abortSignals.timeout(8000)));}catch{page=null;}
 return <CaptureMessages><main className="mx-auto flex min-h-dvh w-full max-w-phone flex-col bg-surface desktop:max-w-[640px]">
  <header className="sticky top-0 z-20 flex min-h-top-safe items-center justify-between gap-3 bg-surface px-screen-x"><span className="flex items-center gap-2.5"><BrandMark size={28}/><span className="text-[16px] font-semibold">{APP_NAME}</span></span><Link href={withSharedReturn('/sign-in?lang='+locale,returnTo)} className="flex min-h-tap shrink-0 items-center justify-center text-detail font-semibold">{ta('signIn')}</Link></header>
  {/* Only the EN copy is readable in Round 17c; JA awaits designer readback. */}
  {locale==='en'?<section lang="en" className="mx-screen-x mb-4 rounded-field bg-field p-4"><h1 className="text-[17px] font-semibold">{t('publicIntroTitle')}</h1><p className="mt-2 text-detail">{t('publicIntroBody')}</p></section>:null}
  {page?<PublicFeed initial={page}/>:<p role="alert" className="p-screen-x text-detail text-muted">{t('loadFailed')}</p>}
  <footer><LegalLinks/></footer>
 </main></CaptureMessages>;
}
