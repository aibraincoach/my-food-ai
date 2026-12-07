import {Suspense} from 'react';
import LegalDocument, {type LegalSearchParams} from '@/components/legal/LegalDocument';

export default function TermsPage({searchParams}: {searchParams: LegalSearchParams}) {
  return <Suspense fallback={null}><LegalDocument kind="terms" searchParams={searchParams}/></Suspense>;
}
