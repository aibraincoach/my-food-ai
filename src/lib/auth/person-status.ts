import {NextResponse,type NextRequest} from 'next/server';
import {SITE_URL} from '@/lib/brand';
import {resolveLocale} from '@/i18n/locales';
import {abortSignals} from '@/lib/cancellation';

const MAX_SCREEN_BYTES=512*1024;

// Reuse the rendered app screen (including its current CSS/chunk references).
// Next rewrites can lose their status during streaming, so the outer response
// owns the final status. This fetch never receives caller credentials or Host.
async function screen(status:404|503,locale:string):Promise<string>{
  const url=new URL(status===404?'/status/not-found':'/status/error',SITE_URL);
  url.searchParams.set('lang',locale);
  const response=await fetch(url,{headers:{accept:'text/html'},credentials:'omit',redirect:'error',cache:'no-store',signal:abortSignals.timeout(8000)});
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

export async function personStatusResponse(request:NextRequest,status:404|503,apply:(response:NextResponse)=>NextResponse):Promise<NextResponse>{
  const locale=resolveLocale(request.cookies.get('lang')?.value,request.headers.get('accept-language'));
  let html:string|null=null,finalStatus:404|503=status;
  try{html=await screen(status,locale);}catch{
    finalStatus=503;
    // A missing-screen render failure can use the existing generic error screen.
    // A total renderer outage stays503; no retry/recursion or upstream body leaks.
    if(status===404)try{html=await screen(503,locale);}catch{}
  }
  return apply(new NextResponse(html,{status:finalStatus,headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'private, no-store'}}));
}
