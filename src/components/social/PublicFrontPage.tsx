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
import {Icon} from '@/components/ui/Icon';
import PublicFeed from './PublicFeed';
export default async function PublicFrontPage({returnTo}:{returnTo?:string|null}={}){
 await connection();const [t,ta,te,nav,locale]=await Promise.all([getTranslations('feed'),getTranslations('auth'),getTranslations('errors'),getTranslations('navigation'),getLocale()]);
 let page;try{page=await readPublicFeed(await createClient(abortSignals.timeout(8000)));}catch{page=null;}
 return <CaptureMessages><main className="mx-auto flex min-h-dvh w-full max-w-phone flex-col bg-surface desktop:max-w-[640px]">
  <header className="sticky top-0 z-20 flex min-h-top-safe items-center justify-between gap-3 bg-surface px-screen-x"><span className="flex items-center gap-2.5"><BrandMark size={28}/><span className="text-[16px] font-semibold">{APP_NAME}</span></span><Link href="/discover" className="flex min-h-tap items-center gap-1 text-detail font-semibold"><Icon name="compass" size={18}/>{nav('discover')}</Link><Link href={withSharedReturn('/sign-in?lang='+locale,returnTo)} className="flex min-h-tap shrink-0 items-center justify-center text-detail font-semibold">{ta('signIn')}</Link></header>
  <section className="mx-screen-x mb-4 rounded-field bg-field p-4"><h1 className="text-[17px] font-semibold">{t('publicIntroTitle')}</h1><p className="mt-2 text-detail">{t('publicIntroBody')}</p><div className="mt-3 flex gap-5 text-[14px]">{(['camera','entry-text','mic']as const).map((name,index)=><span key={name} className="inline-flex items-center gap-2"><Icon name={name} size={16}/>{t((['publicSnap','publicType','publicSay']as const)[index])}</span>)}</div></section>
  {page?<PublicFeed initial={page}/>:<p role="alert" className="p-screen-x text-detail text-muted">{t('loadFailed')}</p>}
  <div className="sticky bottom-[calc(27px+env(safe-area-inset-bottom))] z-20 mx-screen-x mb-7 mt-4 bg-transparent"><Link href="/first-meal" className="flex min-h-[52px] items-center justify-center gap-2 rounded-full bg-text font-semibold text-surface"><Icon name="camera" size={18}/>{te('getStarted')}</Link></div><footer><LegalLinks/></footer>
 </main></CaptureMessages>;
}
