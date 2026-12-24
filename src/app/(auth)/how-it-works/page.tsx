import Link from 'next/link';
import {connection} from 'next/server';
import {getLocale, getTranslations} from 'next-intl/server';
import {Suspense} from 'react';
import type {Metadata} from 'next';
import {APP_NAME} from '@/lib/brand';
import {buildReadyMessage} from '@/lib/push/ready-message';
import {legalLabels, legalLanguageNames, type LegalLocale} from '@/lib/legal/content';
import {createClient} from '@/lib/supabase/server';
import {withSharedReturn} from '@/lib/auth/shared-return';
import {formatEnergy, formatNutrient} from '@/i18n/format';
import {Icon, type IconName} from '@/components/ui/Icon';
import {BrandMark} from '@/components/BrandMark';
import TabsLayout from '@/app/(tabs)/layout';
import {HowItWorksSectionProvider, HowItWorksReturnLink, HowItWorksLogMeal, HowItWorksNotice} from '@/components/how-it-works/HowItWorksClient';

type Props = {searchParams: Promise<{lang?: string; returnTo?: string; notice?: string}>};

export async function generateMetadata(): Promise<Metadata> {
  const [t, about] = await Promise.all([getTranslations('howItWorks'), getTranslations('about')]);
  return {title: about('title'), description: t('intro')};
}

export default function HowItWorksPage(props: Props) {
  return <Suspense fallback={null}><HowItWorksContent {...props}/></Suspense>;
}

async function signedInNow(): Promise<boolean> {
  try {
    const db = await createClient();
    const {data: {user}} = await db.auth.getUser();
    return Boolean(user && !user.is_anonymous);
  } catch {
    return false;
  }
}

function PlateArt({width = 74.4, height = 120, className = ''}: {width?: number; height?: number; className?: string}) {
  return <div className={`relative overflow-hidden rounded-[14px] bg-[#E9E4DA] ${className}`} style={{height}} aria-hidden="true">
    <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-circle bg-white" style={{width: width * 0.84, height: width * 0.84, boxShadow: '0 0 0 1px #E3E0DA'}}/>
    <div className="absolute left-1/2 top-1/2 rounded-[15px] bg-card" style={{width: width * 0.55, height: width * 0.4, marginLeft: -width * 0.34, marginTop: -width * 0.28, boxShadow: '0 0 0 3px oklch(0.72 0.14 25)'}}/>
    <div className="absolute left-1/2 top-1/2 rounded-[9px] bg-[#C98B5E]" style={{width: width * 0.36, height: width * 0.26, marginLeft: width * 0.02, marginTop: width * 0.02, boxShadow: '0 0 0 3px oklch(0.72 0.14 150)'}}/>
  </div>;
}

function Point({icon, title, body, children}: {icon: IconName; title: string; body: string; children?: React.ReactNode}) {
  return <div className="flex items-start gap-3">
    <span className="flex size-10 shrink-0 items-center justify-center rounded-[12px] bg-white ring-1 ring-inset ring-line"><Icon name={icon} size={22}/></span>
    <div className="flex flex-col gap-[3px]">
      <span className="text-[16px] font-semibold">{title}</span>
      <p className="text-[14px] leading-[1.6] text-muted">{body}</p>
      {children}
    </div>
  </div>;
}

function Numbered({number, title, children}: {number: number; title: string; children: React.ReactNode}) {
  return <div className="flex items-start gap-3">
    <span className="flex size-7 shrink-0 items-center justify-center rounded-circle bg-text text-[13px] font-semibold text-surface">{number}</span>
    <div className="flex flex-col gap-1">
      <span className="text-[17px] font-semibold leading-7">{title}</span>
      <p className="text-[14px] leading-[1.6] text-muted">{children}</p>
    </div>
  </div>;
}

async function HowItWorksContent({searchParams}: Props) {
  await connection();
  const [locale, params, t, about, push, post, card, nav] = await Promise.all([
    getLocale(), searchParams,
    getTranslations('howItWorks'), getTranslations('about'), getTranslations('push'), getTranslations('post'), getTranslations('card'), getTranslations('navigation'),
  ]);
  const signedIn = await signedInNow();
  const language: LegalLocale = locale === 'ja' ? 'ja' : 'en';
  const labels = legalLabels[language];
  const aboutTitle = about('title');
  const sourceJoin = language === 'ja' ? '、' : ', ';
  // The notification picture is drawn by the same code that writes the real finished-meal push.
  const readyMessage = buildReadyMessage({locale: language, items: [{name: t('notificationTitle')}], totals: {calories: 496, protein_g: 24}});
  const sources = `${card('sourceUsda')}${sourceJoin}${card('sourceEstimate')}`;
  const languagePrefix = labels.language + ': ';
  const stepLabels = [`1 · ${t('step1Title')}`, `2 · ${t('step2Title')}`, `3 · ${t('step3Title')}`];
  const exampleRows = [
    {name: t('exampleRamen'), kcal: 412},
    {name: t('exampleEgg'), kcal: 78},
    {name: t('exampleOnion'), kcal: 6},
  ];

  const header = signedIn
    ? <header className="sticky top-0 z-30 flex h-14 items-center gap-2 bg-surface/95 px-screen-x backdrop-blur desktop:px-0">
        <Link href="/profile" aria-label={t('backToProfile')} className="flex min-h-tap min-w-tap items-center"><Icon name="back" size={22}/></Link>
        <span className="text-sheet-title">{aboutTitle}</span>
      </header>
    : <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-3 bg-surface/95 px-screen-x backdrop-blur desktop:px-0">
        <Link href={withSharedReturn(`/?lang=${language}`, params.returnTo)} className="flex items-center gap-2.5 text-[15px] font-semibold tracking-[-0.2px]"><BrandMark size={28}/>{APP_NAME}</Link>
        <nav aria-label={nav('primary')} className="flex items-center gap-4">
          <span className="hidden text-[14px] font-semibold underline underline-offset-[3px] desktop:inline">{t('navHowItWorks')}</span>
          <Link href={`/about?lang=${language}`} className="hidden min-h-tap items-center text-[14px] desktop:inline-flex">{labels.about}</Link>
          <HowItWorksReturnLink base={`/sign-in?lang=${language}`} className="inline-flex min-h-tap items-center text-[15px] font-semibold underline underline-offset-[3px]">{t('signIn')}</HowItWorksReturnLink>
          <HowItWorksReturnLink base={`/sign-up?lang=${language}`} className="hidden min-h-10 items-center rounded-field bg-text px-4 text-[14px] font-semibold text-surface desktop:inline-flex">{t('createAccount')}</HowItWorksReturnLink>
        </nav>
      </header>;

  const topActions = signedIn
    ? <HowItWorksLogMeal className="mt-1.5 flex min-h-12 w-full items-center justify-center rounded-field bg-text px-4 text-[15px] font-semibold text-surface">{t('logMeal')}</HowItWorksLogMeal>
    : <div className="mt-1.5 flex flex-col gap-1">
        <HowItWorksReturnLink base={`/sign-up?lang=${language}`} className="flex min-h-12 w-full items-center justify-center rounded-field bg-text px-4 text-[15px] font-semibold text-surface">{t('createAccount')}</HowItWorksReturnLink>
        <div className="flex min-h-11 flex-wrap items-center justify-center gap-1.5 text-[14px]">
          <span className="text-muted">{t('haveAccount')}</span>
          <HowItWorksReturnLink base={`/sign-in?lang=${language}`} className="inline-flex min-h-11 items-center font-semibold underline underline-offset-[3px]">{t('signIn')}</HowItWorksReturnLink>
        </div>
      </div>;

  const step2Visual = <div className="flex h-[120px] items-center gap-3 rounded-[14px] bg-white p-3.5 ring-1 ring-inset ring-line">
    <PlateArt width={57} height={92} className="!w-[92px] shrink-0 how-it-works-develop"/>
    <div className="flex flex-1 flex-col gap-2">
      <span className="text-[13px] text-muted">{post('workingOutNutrition')}</span>
      <div className="h-3 w-[90%] rounded-chip bg-[linear-gradient(90deg,#ECE9E3_25%,#F6F4F0_50%,#ECE9E3_75%)] bg-[length:200%_100%] animate-shimmer"/>
      <div className="h-3 w-[60%] rounded-chip bg-[linear-gradient(90deg,#ECE9E3_25%,#F6F4F0_50%,#ECE9E3_75%)] bg-[length:200%_100%] animate-shimmer"/>
    </div>
  </div>;

  const notificationVisual = <div className="flex h-[120px] items-center rounded-[14px] px-2.5" style={{background: 'linear-gradient(160deg,#3B4A5A,#1B222B)'}}>
    <div className="flex flex-1 flex-col gap-0.5 rounded-[16px] bg-white/90 px-3 py-2.5">
      <div className="flex justify-between text-[11px] text-[#444]"><span>{APP_NAME}</span><span>{t('notificationNow')}</span></div>
      <div className="text-[14px] font-semibold">{readyMessage.title}</div>
      {readyMessage.body && <div className="text-[13px] leading-[1.35]">{readyMessage.body}</div>}
    </div>
  </div>;

  const footer = <footer className="mt-2 rounded-none bg-card px-screen-x pb-8 pt-5 desktop:mt-8 desktop:rounded-[16px] desktop:px-5">
    <nav aria-label={labels.navigation} className="grid grid-cols-2 gap-x-4 desktop:flex desktop:flex-wrap desktop:justify-between desktop:gap-x-3">
      {[
        [`/how-it-works?lang=${language}`, t('navHowItWorks'), true],
        [`/about?lang=${language}`, labels.about, false],
        [`/contact?lang=${language}`, labels.contactPage, false],
        [`/privacy?lang=${language}`, labels.privacy, false],
        [`/terms?lang=${language}`, labels.terms, false],
        ['/api', labels.apiAndAgents, false],
      ].map(([href, label, current]) => <Link key={String(href)} href={String(href)} aria-current={current ? 'page' : undefined} className={`flex min-h-tap items-center text-[14px] ${current ? 'font-semibold underline underline-offset-4' : ''}`}>{label}</Link>)}
    </nav>
    <p className="flex min-h-tap items-center text-[13px] text-muted">
      <span>{languagePrefix}</span>
      <Link href="/how-it-works?lang=en" hrefLang="en" lang="en" aria-current={language === 'en' ? 'page' : undefined} className="underline underline-offset-4">{legalLanguageNames.en}</Link>
      <span>&nbsp;·&nbsp;</span>
      <Link href="/how-it-works?lang=ja" hrefLang="ja" lang="ja" aria-current={language === 'ja' ? 'page' : undefined} className="underline underline-offset-4">{legalLanguageNames.ja}</Link>
    </p>
  </footer>;

  const page = <main className="mx-auto flex min-h-dvh w-full max-w-phone flex-col bg-surface pb-10 text-text desktop:max-w-[720px] desktop:px-0 desktop:pb-16">
    <HowItWorksSectionProvider>
      {header}
      <div className="flex flex-col gap-10 px-screen-x pt-1 desktop:px-0">
        <section className="flex flex-col gap-3.5 desktop:grid desktop:grid-cols-[1fr_250px] desktop:items-center desktop:gap-8">
          <div className="flex flex-col gap-3.5">
            <span className="text-[13px] font-semibold text-accent">{aboutTitle}</span>
            <h1 className="text-[32px] font-semibold leading-[1.15] tracking-[-0.8px] text-balance desktop:text-[40px]">{t('headline')}</h1>
            <p className="text-[16px] leading-[1.6] text-muted">{t('intro')}</p>
            {topActions}
          </div>
          <div className="hidden flex-col gap-2 desktop:flex" aria-hidden="true">
            <div className="flex flex-col gap-1">
              <PlateArt className="h-[120px] w-full"/>
              <span className="text-[12px] font-semibold">{stepLabels[0]}</span>
            </div>
            <div className="flex flex-col gap-1">{step2Visual}<span className="text-[12px] font-semibold">{stepLabels[1]}</span></div>
            <div className="flex flex-col gap-1">{notificationVisual}<span className="text-[12px] font-semibold">{stepLabels[2]}</span></div>
          </div>
        </section>

        <section id="method" className="scroll-mt-16 flex flex-col gap-5">
          <h2 className="text-title">{t('methodTitle')}</h2>
          <div className="flex flex-col gap-2.5 desktop:hidden">
            <div className="flex flex-col gap-2.5">
              <PlateArt className="h-[120px] w-full"/>
              <Numbered number={1} title={t('step1Title')}>{t('step1Body')}</Numbered>
            </div>
            <div className="flex flex-col gap-2.5">
              {step2Visual}
              <Numbered number={2} title={t('step2Title')}>{t('step2Before')}<b className="font-semibold text-text">{t('typicalTime')}</b>{t('step2After')}</Numbered>
            </div>
            <div className="flex flex-col gap-2.5">
              {notificationVisual}
              <Numbered number={3} title={t('step3Title')}>{t('step3Body')}</Numbered>
            </div>
          </div>
          <div className="hidden desktop:grid desktop:grid-cols-3 desktop:gap-6">
            <Numbered number={1} title={t('step1Title')}>{t('step1Body')}</Numbered>
            <Numbered number={2} title={t('step2Title')}>{t('step2Before')}<b className="font-semibold text-text">{t('typicalTime')}</b>{t('step2After')}</Numbered>
            <Numbered number={3} title={t('step3Title')}>{t('step3Body')}</Numbered>
          </div>
        </section>

        <section className="flex flex-col gap-3 rounded-[16px] bg-card p-5">
          <h2 className="text-title">{t('whyTitle')}</h2>
          <p className="text-[15px] leading-[1.6] text-muted">{t('whyBody1')}</p>
          <p className="text-[15px] leading-[1.6] text-muted">{t('whyBody2')}</p>
        </section>

        <section id="trust" className="scroll-mt-16 flex flex-col gap-[18px]">
          <div className="flex flex-col gap-3">
            <h2 className="text-title">{t('trustTitle')}</h2>
            <p className="text-[15px] leading-[1.6] text-muted">{t('trustIntro')}</p>
          </div>
          <Point icon="eye" title={t('trustPhotoTitle')} body={t('trustPhotoBody')}/>
          <Point icon="book" title={t('trustDataTitle')} body={about('source')}/>
          <Point icon="waves" title={t('trustEstimateTitle')} body={t('trustEstimateBody')}/>
          <Point icon="pencil" title={t('trustCorrectTitle')} body={t('trustCorrectBody')}/>
          <div className="flex flex-col rounded-[16px] bg-white px-4 pb-1.5 pt-3.5 ring-1 ring-inset ring-line">
            <div className="mb-2.5 flex items-center gap-2">
              <span className="inline-flex h-[22px] shrink-0 items-center whitespace-nowrap rounded-full bg-card px-[9px] text-[12px] font-semibold">{t('exampleLabel')}</span>
              <span className="flex-1 text-[14px] font-semibold">{t('notificationTitle')}</span>
            </div>
            <PlateArt className="h-[120px] w-full"/>
            <div className="pb-0.5 pt-2.5 text-[30px] font-light">{formatEnergy(language, 496)} <span className="text-[13px] text-muted">kcal</span></div>
            {exampleRows.map(row => <div key={row.name} className="flex min-h-12 items-center gap-2 border-b border-hairline">
              <span className="flex-1 text-[14px] font-semibold">{row.name}</span>
              <span className="w-16 text-right text-[14px]">{formatEnergy(language, row.kcal)} kcal</span>
            </div>)}
            <p className="mt-2.5 text-[12px] leading-[1.5] text-muted">{card('sourceLead', {sources})}</p>
            <div className="flex flex-wrap gap-5"><span className="text-[14px] font-semibold">{t('correctCta')}</span></div>
          </div>
        </section>

        <section id="different" className="scroll-mt-16 flex flex-col gap-1.5">
          <h2 className="text-title">{t('differentTitle')}</h2>
          <div className="flex flex-col desktop:grid desktop:grid-cols-4 desktop:gap-3">
            <div className="flex items-start gap-3 border-b border-hairline py-3.5 desktop:flex-col desktop:gap-1.5 desktop:rounded-[16px] desktop:border desktop:border-line desktop:bg-white desktop:p-[22px]">
              <Icon name="agent" size={24} className="shrink-0"/>
              <div className="flex flex-1 flex-col gap-[3px]">
                <span className="text-[16px] font-semibold desktop:text-[17px]">{t('differentAgentTitle')}</span>
                <p className="text-[14px] leading-[1.6] text-muted desktop:text-[15px]">{t('differentAgentBody')}</p>
                <Link href="/agents/guide" className="inline-flex min-h-11 items-center text-[14px] font-semibold underline underline-offset-[3px]">{t('agentGuideLink')}</Link>
              </div>
            </div>
            <div className="flex items-start gap-3 border-b border-hairline py-3.5 desktop:flex-col desktop:gap-1.5 desktop:rounded-[16px] desktop:border desktop:border-line desktop:bg-white desktop:p-[22px]">
              <Icon name="feed" size={24} className="shrink-0"/>
              <div className="flex flex-1 flex-col gap-[3px]"><span className="text-[16px] font-semibold desktop:text-[17px]">{t('differentFeedTitle')}</span><p className="text-[14px] leading-[1.6] text-muted desktop:text-[15px]">{t('differentFeedBody')}</p></div>
            </div>
            <div className="flex items-start gap-3 border-b border-hairline py-3.5 desktop:flex-col desktop:gap-1.5 desktop:rounded-[16px] desktop:border desktop:border-line desktop:bg-white desktop:p-[22px]">
              <Icon name="lock" size={24} className="shrink-0"/>
              <div className="flex flex-1 flex-col gap-[3px]"><span className="text-[16px] font-semibold desktop:text-[17px]">{t('differentAudienceTitle')}</span><p className="text-[14px] leading-[1.6] text-muted desktop:text-[15px]">{t('differentAudienceBody')}</p></div>
            </div>
            <div className="flex items-start gap-3 border-b border-hairline py-3.5 desktop:flex-col desktop:gap-1.5 desktop:rounded-[16px] desktop:border desktop:border-line desktop:bg-white desktop:p-[22px]">
              <Icon name="trash" size={24} className="shrink-0"/>
              <div className="flex flex-1 flex-col gap-[3px]"><span className="text-[16px] font-semibold desktop:text-[17px]">{t('differentYoursTitle')}</span><p className="text-[14px] leading-[1.6] text-muted desktop:text-[15px]">{t('differentYoursBody')}</p></div>
            </div>
          </div>
        </section>

        <section id="start" className="scroll-mt-16 rounded-[16px] bg-white p-6 ring-1 ring-inset ring-line desktop:flex desktop:items-center desktop:gap-10 desktop:rounded-[20px] desktop:bg-text desktop:p-10 desktop:text-surface">
          <div className="flex flex-1 flex-col gap-3">
            <h2 className="text-title desktop:text-[28px]">{t('startTitle')}</h2>
            <p className="text-[15px] leading-[1.6] text-muted desktop:text-[16px] desktop:text-surface/80">{t('startBody')}</p>
          </div>
          {signedIn
            ? <HowItWorksLogMeal className="mt-3 flex min-h-12 w-full items-center justify-center rounded-field bg-text px-4 text-[15px] font-semibold text-surface desktop:mt-0 desktop:w-[280px] desktop:shrink-0 desktop:bg-surface desktop:text-text">{t('logMeal')}</HowItWorksLogMeal>
            : <div className="mt-3 flex flex-col gap-2.5 desktop:mt-0 desktop:w-[280px] desktop:shrink-0">
                <HowItWorksReturnLink base={`/sign-up?lang=${language}`} className="flex min-h-12 w-full items-center justify-center rounded-field bg-text px-4 text-[15px] font-semibold text-surface desktop:bg-surface desktop:text-text">{t('createAccount')}</HowItWorksReturnLink>
                <div className="flex min-h-11 flex-wrap items-center justify-center gap-1.5 text-[14px]">
                  <span className="text-muted desktop:text-surface/80">{t('haveAccount')}</span>
                  <HowItWorksReturnLink base={`/sign-in?lang=${language}`} className="inline-flex min-h-11 items-center font-semibold underline underline-offset-[3px]">{t('signIn')}</HowItWorksReturnLink>
                </div>
              </div>}
        </section>

        <section id="technical" className="border-y border-hairline">
          <details className="group">
            <summary className="flex min-h-16 cursor-pointer list-none items-center gap-3 py-2.5 [&::-webkit-details-marker]:hidden">
              <span className="flex flex-1 flex-col gap-0.5">
                <span className="text-[16px] font-semibold">{t('technicalTitle')}</span>
                <span className="text-[13px] leading-[1.4] text-muted">{t('technicalSummary')}</span>
              </span>
              <Icon name="chevron-down" size={20} className="shrink-0 transition-transform group-open:rotate-180 motion-reduce:transition-none"/>
            </summary>
            <div className="flex flex-col gap-4 pb-4">
              <div>
                <h3 className="text-sheet-title">{about('photoTitle')}</h3>
                <ol className="mt-2 list-decimal space-y-2 pl-5 text-[14px] leading-[1.5]">
                  {['upload', 'outline', 'name', 'source', 'correction', 'leftovers'].map(key => <li key={key}>{about(key as 'upload')}</li>)}
                </ol>
              </div>
              <div>
                <h3 className="text-sheet-title">{about('modelsTitle')}</h3>
                <ul className="mt-2 space-y-3 text-[14px] leading-[1.5]">
                  {([
                    ['SAM 3.1', 'sam-3.1', 'samJob'],
                    ['Muse Spark 1.3', 'muse-spark-1.3', 'sparkJob'],
                    ['Muse Voice Transcribe 1.0', 'muse-voice-transcribe-1.0', 'voiceJob'],
                    ['Muse Spark Open (Meta open weights on Baseten)', 'meta-models/muse-spark-open-1026', 'openJob'],
                  ] as const).map(([name, id, job]) => <li key={id}><span className="font-semibold">{name}</span> <span className="text-muted">({id})</span><br/>{about(job)}</li>)}
                </ul>
                <p className="mt-3 text-[14px] leading-[1.5] text-muted">{about('modelNote')}</p>
              </div>
            </div>
          </details>
        </section>

        {footer}
      </div>
      {signedIn && params.notice === '1' && <HowItWorksNotice text={t('notice')} raised/>}
    </HowItWorksSectionProvider>
  </main>;

  return signedIn ? <TabsLayout>{page}</TabsLayout> : page;
}
