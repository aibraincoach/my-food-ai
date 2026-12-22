import {headers} from 'next/headers';
import {APP_NAME, SITE_URL, publicAppUrl} from '@/lib/brand';
import DiagnosticsRecorder from '@/components/DiagnosticsRecorder';
import DeferredEffects from '@/components/DeferredEffects';
import LocaleReporter from '@/components/i18n/LocaleReporter';
import {getLocale,getMessages,getTimeZone,getTranslations} from 'next-intl/server';
import StrictIntlProvider from '@/components/i18n/StrictIntlProvider';
import type { Metadata, Viewport } from "next";
import { Suspense } from "react";
import { font } from "@/lib/theme/font";
import { tokens } from "@/lib/theme/tokens";
import ServiceWorkerRegistration from "@/components/ServiceWorkerRegistration";
import SignedInAppPresenceBeacon from "@/components/SignedInAppPresenceBeacon";
import PostOpenTransition from "@/components/PostOpenTransition";
import FeedCacheMutations from "@/components/FeedCacheMutations";
import DeletePostSheet from "@/components/DeletePostSheet";
import "./globals.css";

export async function generateMetadata(): Promise<Metadata> {
 const t=await getTranslations('metadata');
 const pathHeader=(await headers()).get('x-mfa-app-path');
 const pathname=pathHeader?.startsWith('/') && !pathHeader.startsWith('//') && !pathHeader.includes('\\') && !/[\u0000-\u0020?#]/.test(pathHeader) ? pathHeader : '/';
 const canonical=publicAppUrl(pathname);
 return {
  title: {default: APP_NAME, template: `%s | ${APP_NAME}`},
  metadataBase: new URL(SITE_URL),
  alternates: {canonical},
  openGraph: {type: "website", siteName: APP_NAME, title: APP_NAME, description: t('description'), url: canonical, images: [{url: publicAppUrl('/icons/icon-512.png'), width: 512, height: 512, alt: APP_NAME}]},
  twitter: {card: "summary", title: APP_NAME, description: t('description'), images: [publicAppUrl('/icons/icon-512.png')]},
  description: t('description'),
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, statusBarStyle: "default", title: APP_NAME },
  icons: { apple: "/icons/icon-192.png" },
 };
}

// viewport-fit=cover lets the page run under the notch and home indicator; env(safe-area-inset-*) keeps content clear of them.
export const viewport: Viewport = { themeColor: tokens.colors.surface, viewportFit: "cover", interactiveWidget: "resizes-content" };

export default function RootLayout({children}: {children: React.ReactNode}) {
  return <Suspense fallback={null}><LocaleDocument>{children}</LocaleDocument></Suspense>;
}

async function LocaleDocument({children}: {children: React.ReactNode}) {
  const [locale,messages,timeZone]=await Promise.all([getLocale(),getMessages(),getTimeZone()]);
  return (
    <html lang={locale} className="h-full antialiased" data-build={process.env.NEXT_PUBLIC_BUILD}>
      <body className={`${font.className} ${font.variable} flex min-h-dvh flex-col`}>
        <DeferredEffects />
        <Suspense fallback={null}><SignedInAppPresenceBeacon /></Suspense>
        <Suspense fallback={null}><ServiceWorkerRegistration /><DiagnosticsRecorder/></Suspense>
        <LocaleReporter locale={locale}/>
        <Suspense fallback={null}><StrictIntlProvider locale={locale} timeZone={timeZone} messages={{card:messages.card,nutrition:messages.nutrition,feed:messages.feed,post:messages.post,postMenu:messages.postMenu,hints:messages.hints,navigation:messages.navigation,shortcuts:messages.shortcuts,search:messages.search}}><DeletePostSheet /><PostOpenTransition /></StrictIntlProvider></Suspense>
        <FeedCacheMutations />
        <StrictIntlProvider locale={locale} timeZone={timeZone} messages={{navigation:messages.navigation,errors:messages.errors,card:messages.card}}>{children}</StrictIntlProvider>
      </body>
    </html>
  );
}
