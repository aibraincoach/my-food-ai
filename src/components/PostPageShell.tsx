import {useTranslations} from 'next-intl';
import Link from '@/components/DeferredPrefetchLink';
import { Suspense, type ReactNode, type MouseEventHandler } from 'react';
import Sidebar from '@/components/Sidebar';
import {font} from '@/lib/theme/font';
import {Icon} from '@/components/ui/Icon';
// The post page's frame, shared by the page and its loading state so the
// header never moves between the two.
export default function PostPageShell({children,onBack}:{children:ReactNode;onBack?:MouseEventHandler<HTMLAnchorElement>}) {
 const t=useTranslations('post');
 return <><Suspense fallback={null}><Sidebar/></Suspense><main className={`${font.className} mx-auto min-h-dvh w-full max-w-phone bg-surface pb-[calc(100px+env(safe-area-inset-bottom))] text-text desktop:ml-[calc(232px_+_(100%_-_232px_-_640px)/2)] desktop:max-w-[640px]`}>
  <header className="flex h-top-safe items-center justify-between px-inset"><Link href="/" onClick={onBack} className="flex h-tap w-[84px] shrink-0 items-center whitespace-nowrap text-body" aria-label={t('backToFeed')}><Icon name="back" size={22}/>{t('feed')}</Link><h1 className="text-body font-semibold">{t('post')}</h1><span className="w-[84px] shrink-0"/></header>
  {children}
 </main></>;
}
