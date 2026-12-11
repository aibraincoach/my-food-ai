import type {GetServerSidePropsContext} from 'next';
import {isLocale,resolveLocale} from '@/i18n/locales';
import {brandMessages} from '@/lib/brand';
import en from '../../../messages/en.json';
import ja from '../../../messages/ja.json';

/** This local SSR route sets the HTTP status before any document is streamed. */
export function statusDocument(context:GetServerSidePropsContext,status:404|503){
  const hint=context.req.headers['x-mfa-shell-locale'];
  const locale=isLocale(hint)?hint:resolveLocale(context.req.cookies.lang,context.req.headers['accept-language']??null);
  context.res.statusCode=status;
  context.res.setHeader('Cache-Control','private, no-store');
  return{props:{locale,messages:brandMessages({errors:(locale==='ja'?ja:en).errors})}};
}
