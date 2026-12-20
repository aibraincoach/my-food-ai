import Link from 'next/link';
import {getLocale} from 'next-intl/server';
import {APP_NAME} from '@/lib/brand';
import {legalDocuments, legalLabels, legalLanguageNames, LEGAL_CONTACT_EMAIL, type LegalKind} from '@/lib/legal/content';
import LegalLinks, {LegalGroupLinks} from './LegalLinks';
import {legalRequestLocale, type LegalSearchParams} from '@/lib/legal/request';

export type {LegalSearchParams} from '@/lib/legal/request';
export default async function LegalDocument({kind, searchParams}: {kind: LegalKind; searchParams: LegalSearchParams}) {
  const language = await legalRequestLocale(searchParams, getLocale);
  const document = legalDocuments[language][kind];
  const labels = legalLabels[language];
  return <main lang={language} className="mx-auto w-full max-w-[720px] px-inset py-6 text-text">
    <Link href="/" prefetch={false} className="inline-flex min-h-tap items-center text-detail underline underline-offset-4">{APP_NAME} · {labels.home}</Link>
    <div className="mt-4"><LegalGroupLinks current={kind} locale={language}/></div>
    <nav aria-label={labels.language} className="my-4 flex gap-6 text-detail">
      <Link href={`/${kind}?lang=en`} hrefLang="en" lang="en" aria-current={language === 'en' ? 'page' : undefined} className="inline-flex min-h-tap items-center underline underline-offset-4">{legalLanguageNames.en}</Link>
      <Link href={`/${kind}?lang=ja`} hrefLang="ja" lang="ja" aria-current={language === 'ja' ? 'page' : undefined} className="inline-flex min-h-tap items-center underline underline-offset-4">{legalLanguageNames.ja}</Link>
    </nav>
    <article className="break-words">
      <h1 className="text-title">{document.title}</h1>
      <p className="mt-4 text-body">{document.introduction}</p>
      <p className="mt-2 text-detail text-muted" data-legal-updated>{document.updated}</p>
      {document.sections.map(section => <section key={section.title} className="mt-8">
        <h2 className="text-sheet-title">{section.title}</h2>
        {section.paragraphs.map(paragraph => <p key={paragraph} className="mt-3 text-body">{paragraph}</p>)}
        {section.links?.map(link=><p key={link.href} className="mt-3 text-body"><a href={link.href} className="inline-flex min-h-tap items-center underline underline-offset-4">{link.label}</a></p>)}
      </section>)}
    </article>
    <footer className="mt-8 border-t border-hairline"><LegalLinks locale={language} landmark={false}/><p className="break-words text-detail"><span>{labels.contact}{String.fromCharCode(58,32)}</span><a href={`mailto:${LEGAL_CONTACT_EMAIL}`} className="inline-flex min-h-tap items-center underline underline-offset-4">{LEGAL_CONTACT_EMAIL}</a></p></footer>
  </main>;
}
