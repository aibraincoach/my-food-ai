import Link from 'next/link';
import {getLocale} from 'next-intl/server';
import {legalLabels, legalLocale, type LegalLocale} from '@/lib/legal/content';

export default async function LegalLinks({locale}: {locale?: LegalLocale}) {
  const language = locale ?? legalLocale(await getLocale());
  const labels = legalLabels[language];
  return <nav aria-label={labels.navigation} data-legal-links className="flex flex-wrap justify-center gap-x-6 px-inset py-4 text-detail text-muted">
    <Link href={`/privacy?lang=${language}`} className="inline-flex min-h-tap items-center underline underline-offset-4">{labels.privacy}</Link>
    <Link href={`/terms?lang=${language}`} className="inline-flex min-h-tap items-center underline underline-offset-4">{labels.terms}</Link>
  </nav>;
}

export async function JoiningAgreement() {
  const language = legalLocale(await getLocale());
  const labels = legalLabels[language];
  return <p data-joining-agreement className="text-comment text-muted">
    {labels.agreementBefore}<Link className="inline-flex min-h-tap items-center underline underline-offset-4" href={`/terms?lang=${language}`}>{labels.terms}</Link>
    {labels.agreementBetween}<Link className="inline-flex min-h-tap items-center underline underline-offset-4" href={`/privacy?lang=${language}`}>{labels.privacy}</Link>{labels.agreementAfter}
  </p>;
}
