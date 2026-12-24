import {withSharedReturn} from '@/lib/auth/shared-return';
import {connection} from 'next/server';
import Link from 'next/link';
import {getLocale,getTranslations} from 'next-intl/server';
import {createClient} from '@/lib/supabase/server';
import {abortSignals} from '@/lib/cancellation';
import {readSharedFirstPage} from '@/lib/social/public-feed';
import CaptureMessages from '@/components/i18n/CaptureMessages';
import {BrandMark} from '@/components/BrandMark';
import {APP_NAME} from '@/lib/brand';
import {legalLabels,legalLocale} from '@/lib/legal/content';
import {Icon} from '@/components/ui/Icon';
import PublicFeed from './PublicFeed';
import {mealStatisticsViewer,recordServedMeals} from '@/lib/social/meal-statistics';

const methods=[['camera','photo'],['entry-text','words'],['mic','voice']] as const;

export default async function PublicFrontPage({returnTo}:{returnTo?:string|null}={}) {
  await connection();
  const [t,auth,feed,agents,nav,locale]=await Promise.all([
    getTranslations('publicFront'),getTranslations('auth'),getTranslations('feed'),getTranslations('agents'),getTranslations('navigation'),getLocale(),
  ]);
  let page;
  try {
    // The feed read is shared across visitors; the served impression is not.
    const db=await createClient(abortSignals.timeout(8000));
    const viewer=mealStatisticsViewer(db);
    page=await readSharedFirstPage(db,locale);
    if(page.cards.length)recordServedMeals(page.cards.map(meal=>meal.id),viewer);
  } catch {
    page=null;
  }
  const signIn=withSharedReturn('/sign-in?lang='+locale,returnTo);
  const signUp=withSharedReturn('/sign-up?lang='+locale,returnTo??'/first-meal');
  const legal=legalLabels[legalLocale(locale)];
  const footerLinks=[
    [withSharedReturn('/how-it-works?lang='+locale,returnTo),legal.howItWorks],
    ['/about?lang='+locale,legal.about],['/contact?lang='+locale,legal.contactPage],
    ['/privacy?lang='+locale,legal.privacy],['/terms?lang='+locale,legal.terms],
    ['/api',legal.apiAndAgents],
  ];
  // Server request time for the example cards' relative age; rendered once per request, not re-rendered.
  // eslint-disable-next-line react-hooks/purity
  const readAt=Date.now();

  return <CaptureMessages publicFront>
    <main className="mx-auto flex min-h-dvh w-full max-w-phone flex-col bg-surface desktop:h-dvh desktop:max-w-none desktop:px-6">
      <header className="flex min-h-12 shrink-0 items-center justify-between px-screen-x pt-[env(safe-area-inset-top)] desktop:min-h-14 desktop:px-3">
        <span className="flex items-center gap-2.5 text-[16px] font-semibold tracking-[-0.2px]">
          <BrandMark size={28}/>{APP_NAME}
        </span>
        <Link href="/discover" className="flex min-h-tap items-center gap-1 text-[15px] font-semibold"><Icon name="compass" size={18}/>{nav('discover')}</Link>
        <Link href={signIn} className="flex min-h-tap items-center text-[15px] font-semibold">{auth('signIn')}</Link>
      </header>
      <div className="flex flex-1 flex-col desktop:min-h-0 desktop:flex-row">
        <div className="px-screen-x pb-1 pt-3 desktop:min-h-0 desktop:w-[min(42%,520px)] desktop:shrink-0 desktop:overflow-y-auto desktop:pb-10 desktop:pl-10 desktop:pr-0 desktop:pt-10">
          <section aria-labelledby="front-title">
            <h1 id="front-title" className="text-[22px] leading-[1.3] font-semibold tracking-[-0.3px] desktop:text-[34px] desktop:leading-[1.2] desktop:tracking-[-0.6px]">{t('headline')}</h1>
            <p className="mt-2 text-[14px] leading-[1.45] text-muted desktop:mt-3.5 desktop:text-[17px] desktop:leading-normal">{t('description')}</p>
            <div className="mt-[18px] flex gap-2 desktop:mt-[22px] desktop:w-full desktop:max-w-[360px] desktop:gap-2.5">
              <Link href={signUp} className="flex min-h-12 flex-1 items-center justify-center rounded-field bg-text px-4 text-detail font-semibold text-surface desktop:min-h-[52px]">{t('createAccount')}</Link>
              <Link href={signIn} className="flex min-h-12 flex-1 items-center justify-center rounded-field border border-hairline bg-surface px-4 text-detail font-semibold desktop:min-h-[52px]">{auth('signIn')}</Link>
            </div>
            <Link href={withSharedReturn('/how-it-works?lang='+locale,returnTo)} className="mt-2 inline-flex min-h-tap items-center text-[13px] font-semibold underline underline-offset-[3px]"><span>{t('howItWorks')}</span><span aria-hidden="true" className="ml-1">›</span></Link>
          </section>
          <section aria-labelledby="front-capabilities" className="mt-5 flex flex-col gap-2.5 desktop:mt-8">
            <h2 id="front-capabilities" className="text-[13px] font-semibold">{t('whatItDoes')}</h2>
            <ul className="grid grid-cols-3 gap-2">
              {methods.map(([icon,key])=><li key={key} className="flex flex-col items-center gap-1.5 rounded-field bg-card px-1 py-3 text-[13px]">
                <Icon name={icon} size={20}/>{t(key)}
              </li>)}
            </ul>
            <div className="flex items-start gap-2.5 text-[13px] leading-[1.4]">
              <Icon name="person-plus" size={20} className="shrink-0"/>
              <div><p className="font-semibold">{t('assistant')}</p><p className="text-muted">{agents('connectHint')}</p></div>
            </div>
          </section>
        </div>
        <section aria-label={t('example')} className="desktop:min-w-0 desktop:flex-1 desktop:overflow-y-auto desktop:pb-4 desktop:pl-6 desktop:pr-10 desktop:pt-10">
          {page?<PublicFeed initial={page} readAt={readAt}/>:<p role="alert" className="p-screen-x text-detail text-muted">{feed('loadFailed')}</p>}
        </section>
      </div>
      <div className="sticky bottom-[calc(27px+env(safe-area-inset-bottom))] z-20 mx-screen-x mb-2 mt-4 bg-transparent desktop:hidden">
        <Link href={signUp} className="flex min-h-[52px] items-center justify-center gap-2 rounded-full bg-text font-semibold text-surface">{t('createAccount')}</Link>
      </div>
      <footer className="shrink-0 border-t border-hairline">
        <nav className="flex flex-wrap justify-center gap-x-5 px-screen-x py-4 text-[13px] text-muted">
          {footerLinks.map(([href,label])=><Link key={href} href={href} className="flex min-h-tap items-center underline underline-offset-4">{label}</Link>)}
        </nav>
      </footer>
    </main>
  </CaptureMessages>;
}
