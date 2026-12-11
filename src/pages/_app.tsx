import Head from 'next/head';
import {APP_NAME} from '@/lib/brand';
import {tokens} from '@/lib/theme/tokens';
import type {AppProps} from 'next/app';
import StrictIntlProvider from '@/components/i18n/StrictIntlProvider';
import {font} from '@/lib/theme/font';
import '@/app/globals.css';

// Local status documents use the existing UI, fonts, CSS and translation policy.
export default function StatusApp({Component,pageProps}:AppProps){
  return <><Head><title>{APP_NAME}</title><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content"/><meta name="theme-color" content={tokens.colors.surface}/></Head><StrictIntlProvider locale={pageProps.locale??'en'} timeZone="UTC" messages={pageProps.messages??{}}>
    <div className={`${font.className} ${font.variable} min-h-dvh`}><Component {...pageProps}/></div>
  </StrictIntlProvider></>;
}
