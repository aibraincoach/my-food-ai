import type {Metadata} from 'next';
import {aboutPage, contactPage, legalDocuments, legalLabels, legalLocale, LEGAL_CONTACT_EMAIL, type LegalKind, type LegalLocale} from './content';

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

export async function infoMetadata(
  kind: 'about' | 'contact',
  searchParams: LegalSearchParams,
  getLocale: () => Promise<string>,
): Promise<Metadata> {
  const language = await legalRequestLocale(searchParams, getLocale);
  const title = kind === 'about' ? aboutPage[language].title : contactPage[language].title;
  const description = kind === 'about' ? aboutPage[language].description : `${legalLabels[language].contact}: ${LEGAL_CONTACT_EMAIL}`;
  return {
    title,
    description,
    openGraph: {type: 'website', title, description},
    twitter: {card: 'summary', title, description},
  };
}
