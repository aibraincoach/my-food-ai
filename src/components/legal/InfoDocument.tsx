import Link from 'next/link';
import {getLocale} from 'next-intl/server';
import {APP_NAME} from '@/lib/brand';
import {aboutPage, contactPage, legalLabels, legalLanguageNames, LEGAL_CONTACT_EMAIL, OPERATOR} from '@/lib/legal/content';
import {LegalGroupLinks} from './LegalLinks';
import {legalRequestLocale, type LegalSearchParams} from '@/lib/legal/request';

export type {LegalSearchParams} from '@/lib/legal/request';
export default async function InfoDocument({kind, searchParams}: {kind: 'about' | 'contact'; searchParams: LegalSearchParams}) {
  const language = await legalRequestLocale(searchParams, getLocale);
  const labels = legalLabels[language];
  return <main lang={language} className="mx-auto w-full max-w-[720px] px-inset py-6 text-text">
    <Link href="/" prefetch={false} className="inline-flex min-h-tap items-center text-detail underline underline-offset-4">{APP_NAME} · {labels.home}</Link>
    <div className="mt-4"><LegalGroupLinks current={kind} locale={language}/></div>
    <nav aria-label={labels.language} className="my-4 flex gap-6 text-detail">
      <Link href={`/${kind}?lang=en`} hrefLang="en" lang="en" aria-current={language === 'en' ? 'page' : undefined} className="inline-flex min-h-tap items-center underline underline-offset-4">{legalLanguageNames.en}</Link>
      <Link href={`/${kind}?lang=ja`} hrefLang="ja" lang="ja" aria-current={language === 'ja' ? 'page' : undefined} className="inline-flex min-h-tap items-center underline underline-offset-4">{legalLanguageNames.ja}</Link>
    </nav>
    <article className="break-words">
      <h1 className="text-title">{kind === 'about' ? aboutPage[language].title : contactPage[language].title}</h1>
      {kind === 'about' ? <>
        <p className="mt-4 text-sheet-title font-semibold">{APP_NAME}</p>
        <p className="mt-2 text-body">{aboutPage[language].description}</p>
        <p className="mt-6 text-meta text-muted">{labels.whoRuns}</p>
        <p className="mt-1 text-body font-semibold break-words">{OPERATOR.legalName}</p>
        <p className="mt-1 text-body break-words">{OPERATOR.place}</p>
        <div className="mt-6 flex flex-col">
          <Link href={`/how-it-works?lang=${language}`} className="flex min-h-tap items-center justify-between border-b border-hairline text-body"><span>{labels.howItWorks}</span><span aria-hidden="true" className="text-muted">›</span></Link>
          <Link href={`/privacy?lang=${language}`} className="flex min-h-tap items-center justify-between border-b border-hairline text-body"><span>{labels.privacy}</span><span aria-hidden="true" className="text-muted">›</span></Link>
          <Link href={`/terms?lang=${language}`} className="flex min-h-tap items-center justify-between border-b border-hairline text-body"><span>{labels.terms}</span><span aria-hidden="true" className="text-muted">›</span></Link>
          <Link href={`/contact?lang=${language}`} className="flex min-h-tap items-center justify-between border-b border-hairline text-body"><span>{labels.contactPage}</span><span aria-hidden="true" className="text-muted">›</span></Link>
        </div>
      </> : <div className="mt-4 border-b border-hairline py-3">
        <p className="text-meta text-muted">{labels.contact}</p>
        <a href={`mailto:${LEGAL_CONTACT_EMAIL}`} className="mt-1 inline-flex min-h-tap items-center break-all text-body font-semibold underline underline-offset-4">{LEGAL_CONTACT_EMAIL}</a>
      </div>}
    </article>
  </main>;
}
