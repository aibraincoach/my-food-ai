import type {Metadata} from 'next';
import {legalDocuments, legalLocale, type LegalKind, type LegalLocale} from './content';

export type LegalSearchParams = Promise<{lang?: string | string[]}>;

/** The visible document and its metadata use the same validated request locale. */
export async function legalRequestLocale(
  searchParams: LegalSearchParams,
  getLocale: () => Promise<string>,
): Promise<LegalLocale> {
  const requested = (await searchParams).lang;
  return requested === 'en' || requested === 'ja' ? requested : legalLocale(await getLocale());
}

export async function legalMetadata(
  kind: LegalKind,
  searchParams: LegalSearchParams,
  getLocale: () => Promise<string>,
): Promise<Metadata> {
  const language = await legalRequestLocale(searchParams, getLocale);
  const document = legalDocuments[language][kind];
  return {
    title: document.title,
    description: document.introduction,
    openGraph: {type: 'website', title: document.title, description: document.introduction},
    twitter: {card: 'summary', title: document.title, description: document.introduction},
  };
}
