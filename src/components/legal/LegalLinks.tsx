import Link from 'next/link';
import {getLocale} from 'next-intl/server';
import {legalLabels, legalLocale, type LegalLocale} from '@/lib/legal/content';

export default async function LegalLinks({locale,landmark=true}: {locale?: LegalLocale; landmark?: boolean}) {
  const language = locale ?? legalLocale(await getLocale());
  const labels = legalLabels[language];
  const links = <>
    <Link href={`/how-it-works?lang=${language}`} className="inline-flex min-h-tap items-center underline underline-offset-4">{labels.howItWorks}</Link>
    <Link href={`/about?lang=${language}`} className="inline-flex min-h-tap items-center underline underline-offset-4">{labels.about}</Link>
    <Link href={`/contact?lang=${language}`} className="inline-flex min-h-tap items-center underline underline-offset-4">{labels.contactPage}</Link>
    <Link href={`/privacy?lang=${language}`} className="inline-flex min-h-tap items-center underline underline-offset-4">{labels.privacy}</Link>
    <Link href={`/terms?lang=${language}`} className="inline-flex min-h-tap items-center underline underline-offset-4">{labels.terms}</Link>
    <Link href="/api" className="inline-flex min-h-tap items-center underline underline-offset-4">{labels.apiAndAgents}</Link>
  </>;
  const className="flex flex-wrap justify-center gap-x-4 px-inset py-4 text-detail text-muted";
  return landmark ? <nav aria-label={labels.navigation} data-legal-links className={className}>{links}</nav> : <div data-legal-links className={className}>{links}</div>;
}

export type LegalGroupPage = 'howItWorks' | 'privacy' | 'terms' | 'about' | 'contact';

/** The links shared by the How it works, Privacy, Terms, About us and Contact headers; the current page is underlined. */
export async function LegalGroupLinks({current,locale}: {current: LegalGroupPage; locale?: LegalLocale}) {
  const language = locale ?? legalLocale(await getLocale());
  const labels = legalLabels[language];
  const items: [LegalGroupPage, string, string][] = [
    ['howItWorks', labels.howItWorks, '/how-it-works'],
    ['privacy', labels.privacy, '/privacy'],
    ['terms', labels.terms, '/terms'],
    ['about', labels.about, '/about'],
    ['contact', labels.contactPage, '/contact'],
  ];
  return <nav aria-label={labels.navigation} data-legal-group-links className="flex flex-wrap gap-x-4 gap-y-1 text-detail">
    {items.map(([key, label, path]) => <Link key={key} href={`${path}?lang=${language}`} aria-current={key === current ? 'page' : undefined} className={key === current ? 'inline-flex min-h-tap items-center font-semibold underline underline-offset-4' : 'inline-flex min-h-tap items-center'}>{label}</Link>)}
  </nav>;
}
