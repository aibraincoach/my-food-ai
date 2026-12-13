import Link from 'next/link';
import {connection} from 'next/server';
import {getLocale,getTranslations} from 'next-intl/server';
import {Suspense} from 'react';
import AboutExplanation from '@/components/AboutExplanation';
import LegalLinks from '@/components/legal/LegalLinks';
import {withSharedReturn} from '@/lib/auth/shared-return';

type Props={searchParams:Promise<{returnTo?:string}>};

export default function HowItWorksPage(props:Props) {
  return <Suspense fallback={null}><HowItWorksContent {...props}/></Suspense>;
}

async function HowItWorksContent({searchParams}:Props) {
  await connection();
  const [locale,t,{returnTo}]=await Promise.all([getLocale(),getTranslations('navigation'),searchParams]);
  return <main className="mx-auto w-full max-w-phone px-inset py-6 text-text">
    <Link href={withSharedReturn('/?lang='+locale,returnTo)} className="inline-flex min-h-tap items-center text-detail">{t('home')}</Link>
    <AboutExplanation/>
    <footer className="mt-6 border-t border-hairline"><LegalLinks/></footer>
  </main>;
}
