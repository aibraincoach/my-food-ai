import {Suspense} from 'react';
import {connection} from 'next/server';
import {getTranslations} from 'next-intl/server';
import {APACHE_TEXT as APACHE, CDLA_TEXT as CDLA, FOURSQUARE_TEXT as FOURSQUARE, OVERTURE_FILTERED_NOTICE} from '@/lib/venues/licence-texts';

export default function NoticesPage() {
  return <Suspense fallback={null}><NoticesContent/></Suspense>;
}

async function NoticesContent() {
  await connection();
  const t = await getTranslations('notices');
  return <main className="mx-auto flex max-w-[720px] flex-col gap-5 px-inset py-8 text-body">
    <h1 className="text-month font-semibold">{t('title')}</h1>
    <section className="flex flex-col gap-2">
      <h2 className="text-[17px] font-semibold">{t('overtureHeading')}</h2>
      <p className="text-detail text-muted">{t('overtureBody')}</p>
      <p className="text-meta text-muted">{OVERTURE_FILTERED_NOTICE}</p>
    </section>
    <section className="flex flex-col gap-3">
      <h2 className="text-[17px] font-semibold">{t('licenceHeading')}</h2>
      <pre className="whitespace-pre-wrap text-meta">{CDLA}</pre>
      <pre className="whitespace-pre-wrap text-meta">{APACHE}</pre>
      <pre className="whitespace-pre-wrap text-meta">{FOURSQUARE}</pre>
    </section>
  </main>;
}
