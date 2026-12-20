import {Suspense} from 'react';
import {getLocale} from 'next-intl/server';
import {infoMetadata} from '@/lib/legal/request';
import InfoDocument, {type LegalSearchParams} from '@/components/legal/InfoDocument';

export async function generateMetadata({searchParams}: {searchParams: LegalSearchParams}) {
  return infoMetadata('about', searchParams, getLocale);
}

export default function AboutUsPage({searchParams}: {searchParams: LegalSearchParams}) {
  return <Suspense fallback={null}><InfoDocument kind="about" searchParams={searchParams}/></Suspense>;
}
