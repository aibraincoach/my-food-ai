import {Suspense} from 'react';
import {getLocale} from 'next-intl/server';
import {legalMetadata} from '@/lib/legal/request';
import LegalDocument, {type LegalSearchParams} from '@/components/legal/LegalDocument';

export async function generateMetadata({searchParams}: {searchParams: LegalSearchParams}) {
  return legalMetadata('privacy', searchParams, getLocale);
}

export default function PrivacyPage({searchParams}: {searchParams: LegalSearchParams}) {
  return <Suspense fallback={null}><LegalDocument kind="privacy" searchParams={searchParams}/></Suspense>;
}
