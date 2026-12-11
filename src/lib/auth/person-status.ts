import {NextResponse,type NextRequest} from 'next/server';
import {resolveLocale} from '@/i18n/locales';

const MAX_SCREEN_BYTES=512*1024;

/** Platform deployment identity, never a request Host or a public canonical URL. */
export function personStatusOrigin():string {
  if(process.env.VERCEL==='1'||process.env.VERCEL_ENV){
    const host=process.env.VERCEL_URL;
    if(!host||host.length>253||!host.endsWith('.vercel.app')||!host.split('.').every(label=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)))throw Error('Status deployment unavailable');
    return 'https://'+host;
  }
  // The disposable/native app supplies its own explicit loopback address.
  if(process.env.NODE_ENV!=='production'||process.env.MFA_TEST_DISPOSABLE==='1'){
    const configured=process.env.APP_URL;
    if(configured){
      const url=new URL(configured);
      if(url.origin===configured&&!url.username&&!url.password&&['http:','https:'].includes(url.protocol)&&['127.0.0.1','localhost','[::1]'].includes(url.hostname))return url.origin;
    }
  }
  throw Error('Status deployment unavailable');
}

// Reuse the rendered app screen (including its current CSS/chunk references).
// Next rewrites can lose their status during streaming, so the outer response
// owns the final status. This fetch never receives caller credentials or Host.
async function screen(status:404|503,locale:string,origin:string,signal:AbortSignal):Promise<string>{
  if(signal.aborted)throw signal.reason;
  const url=new URL(status===404?'/status/not-found':'/status/error',origin);
  url.searchParams.set('lang',locale);
  const response=await fetch(url,{headers:{accept:'text/html'},credentials:'omit',redirect:'error',cache:'no-store',signal});
  if(![200,status].includes(response.status)||!response.headers.get('content-type')?.includes('text/html')||!response.body){
    await response.body?.cancel();throw Error('Status screen unavailable');
  }
  const reader=response.body.getReader(),decoder=new TextDecoder();let size=0,html='';
  try{
    for(;;){
      const {done,value}=await reader.read();if(done)break;
      size+=value.byteLength;
      if(size>MAX_SCREEN_BYTES){await reader.cancel();throw Error('Status screen too large');}
      html+=decoder.decode(value,{stream:true});
    }
    html+=decoder.decode();
  }finally{reader.releaseLock();}
  if(!/<html(?:\s|>)/i.test(html))throw Error('Invalid status screen');
  return html;
}

export async function personStatusResponse(request:NextRequest,status:404|503,apply:(response:NextResponse)=>NextResponse,signal:AbortSignal):Promise<NextResponse>{
  const locale=resolveLocale(request.cookies.get('lang')?.value,request.headers.get('accept-language'));
  let html:string|null=null,finalStatus:404|503=status,origin:string|undefined;
  try{origin=personStatusOrigin();html=await screen(status,locale,origin,signal);}catch{
    finalStatus=503;
    // A missing-screen render failure can use the existing generic error screen.
    // A total renderer outage stays503; no retry/recursion or upstream body leaks.
    if(status===404&&origin&&!signal.aborted)try{html=await screen(503,locale,origin,signal);}catch{}
  }
  return apply(new NextResponse(html,{status:finalStatus,headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'private, no-store'}}));
}
