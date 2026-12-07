import Link from 'next/link';
import {getLocale} from 'next-intl/server';
import {APP_NAME} from '@/lib/brand';
import {legalDocuments, legalLabels, legalLocale, type LegalKind} from '@/lib/legal/content';
import LegalLinks from './LegalLinks';

export type LegalSearchParams = Promise<{lang?: string | string[]}>;
export default async function LegalDocument({kind, searchParams}: {kind: LegalKind; searchParams: LegalSearchParams}) {
  const requested = (await searchParams).lang;
  const language = requested === 'en' || requested === 'ja' ? requested : legalLocale(await getLocale());
  const document = legalDocuments[language][kind];
  const labels = legalLabels[language];
  return <main lang={language} className="mx-auto w-full max-w-[720px] px-inset py-6 text-text">
    <Link href="/" className="inline-flex min-h-tap items-center text-detail underline underline-offset-4">{APP_NAME} · {labels.home}</Link>
    <nav aria-label="Language" className="my-4 flex gap-6 text-detail">
      <Link href={`/${kind}?lang=en`} hrefLang="en" lang="en" aria-current={language === 'en' ? 'page' : undefined} className="inline-flex min-h-tap items-center underline underline-offset-4">English</Link>
      <Link href={`/${kind}?lang=ja`} hrefLang="ja" lang="ja" aria-current={language === 'ja' ? 'page' : undefined} className="inline-flex min-h-tap items-center underline underline-offset-4">日本語</Link>
    </nav>
    <article className="break-words">
      <h1 className="text-title">{document.title}</h1>
      <p className="mt-4 text-body">{document.introduction}</p>
      {document.sections.map(section => <section key={section.title} className="mt-8">
        <h2 className="text-sheet-title">{section.title}</h2>
        {section.paragraphs.map(paragraph => <p key={paragraph} className="mt-3 text-body">{paragraph}</p>)}
      </section>)}
    </article>
    <footer className="mt-8 border-t border-hairline"><LegalLinks locale={language}/></footer>
  </main>;
}
