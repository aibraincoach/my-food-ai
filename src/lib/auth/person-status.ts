import {NextResponse,type NextRequest} from 'next/server';
import {resolveLocale} from '@/i18n/locales';

/** Render the existing local screen; never fetch a protected deployment URL. */
export function personStatusResponse(request:NextRequest,status:404|503,apply:(response:NextResponse)=>NextResponse):NextResponse{
  const target=request.nextUrl.clone();
  target.pathname=status===404?'/status/not-found':'/status/error';
  target.search='';
  // Next retains RSC request metadata across a rewrite. Preserve the matching
  // cache key, including the valid initial empty value, and its header inputs.
  const keys=request.nextUrl.searchParams.getAll('_rsc');
  if(keys.length===1&&/^[A-Za-z0-9_-]{0,64}$/.test(keys[0]))target.searchParams.set('_rsc',keys[0]);
  const locale=resolveLocale(request.cookies.get('lang')?.value,request.headers.get('accept-language'));
  const headers=new Headers(request.headers);
  headers.set('x-mfa-shell-locale',locale);
  const response=NextResponse.rewrite(target,{status,request:{headers}});
  response.headers.set('Cache-Control','private, no-store');
  return apply(response);
}
