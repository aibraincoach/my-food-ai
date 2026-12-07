import {Suspense} from 'react';
import LegalDocument, {type LegalSearchParams} from '@/components/legal/LegalDocument';

export default function PrivacyPage({searchParams}: {searchParams: LegalSearchParams}) {
  return <Suspense fallback={null}><LegalDocument kind="privacy" searchParams={searchParams}/></Suspense>;
}
