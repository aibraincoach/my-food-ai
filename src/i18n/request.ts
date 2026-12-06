import {brandMessages} from '@/lib/brand';
import {validZone} from '@/lib/posts/days';
import {cookies, headers} from 'next/headers';
import {getRequestConfig} from 'next-intl/server';
import {isLocale, resolveLocale} from './locales';
import {onError, getMessageFallback} from './strict';

const messageCache = new Map<string, typeof import('../../messages/en.json')>();

export default getRequestConfig(async () => {
  const requestHeaders = await headers();
  // Validated locale hint on the anonymous public documents. Middleware strips
  // the incoming header first; this never grants account or data access.
  const shellLocale = requestHeaders.get('x-mfa-shell-locale');
  const locale = isLocale(shellLocale) ? shellLocale : resolveLocale((await cookies()).get('lang')?.value, requestHeaders.get('accept-language'));
  let messages=messageCache.get(locale);
  if (!messages) {
    messages=brandMessages((await import(`../../messages/${locale}.json`)).default);
    messageCache.set(locale,messages!);
  }
  return {
    locale,
    // Same validated person-zone cookie used by the existing food/Today readers.
    // With no known zone it is UTC; date call sites still use the explicit-zone helper.
    timeZone: validZone((await cookies()).get('time-zone')?.value),
    messages,
    onError,
    getMessageFallback,
  };
});
