import {NextResponse,type NextRequest} from 'next/server';
import {resolveLocale} from '@/i18n/locales';

/** Render the existing local screen; never fetch a protected deployment URL. */
export function personStatusResponse(request:NextRequest,status:404|503,apply:(response:NextResponse)=>NextResponse):NextResponse{
  const target=request.nextUrl.clone();
  target.pathname=status===404?'/status/not-found':'/status/error';
  target.search='';
  const locale=resolveLocale(request.cookies.get('lang')?.value,request.headers.get('accept-language'));
  const headers=new Headers(request.headers);
  headers.set('x-mfa-shell-locale',locale);
  // This error is a document response even when initiated by a stale RSC link.
  for(const name of ['rsc','next-router-state-tree','next-router-prefetch','next-router-segment-prefetch','next-url'])headers.delete(name);
  const response=NextResponse.rewrite(target,{status,request:{headers}});
  response.headers.set('Cache-Control','private, no-store');
  return apply(response);
}
