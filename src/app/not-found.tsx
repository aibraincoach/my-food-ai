import {APP_NAME} from '@/lib/brand';
import {useTranslations} from 'next-intl';
import Link from "next/link";
export default function NotFound() {
 const t=useTranslations('errors');
  return <main className="mx-auto flex min-h-dvh w-full max-w-phone flex-col bg-surface">
    <header className="flex h-top-safe items-center px-inset"><h1 className="text-title">{APP_NAME}</h1></header>
    <div className="px-screen-x py-sheet-top"><p className="text-detail text-muted">{t('notFound')}</p>
      <Link href="/" className="mt-sheet-top inline-flex min-h-tap items-center rounded-full bg-text px-inset text-surface">{t('frontPage')}</Link>
      <Link href="/sign-up" className="ml-4 inline-flex min-h-tap items-center underline">{t('getStarted')}</Link>
    </div>
  </main>;
}
