import 'server-only';
import {abortSignals} from '@/lib/cancellation';
import {cookies} from 'next/headers';
import {resolveLocale,type Locale} from '@/i18n/locales';
import type {SupabaseClient} from '@supabase/supabase-js';

/** Creation follows request.ts's cookie/Accept-Language rule, never shell layout. */
export async function requestAuthorLocale(request:Request):Promise<Locale>{
 return resolveLocale((await cookies()).get('lang')?.value,request.headers.get('accept-language'));
}
export async function publishAuthoredPost(admin:SupabaseClient,kind:'upload_reserve'|'upload_publish'|'food'|'drink'|'copy'|'agent',args:Record<string,unknown>,locale:Locale){
 let staged:string[]=[];
 if(kind==='food'&&args.p_photo){
  const photo=args.p_photo as {path?:unknown};
  const owner=args.p_user_id;
  if(typeof owner!=='string'||typeof photo.path!=='string'||!new RegExp('^'+owner+'/[0-9a-f-]{36}/0[.]jpg$').test(photo.path))throw Error('Food photo is outside the verified owner');
  const writer=await import('@/lib/media/store/write-server');
  if(writer.mediaDualWriteEnabled()){
   staged=[photo.path,photo.path.replace(/\.jpg$/,'.feed.jpg')];
   for(const path of staged)await writer.mirrorPrimaryCopy(admin,path,{maxBytes:20*1024*1024,signal:abortSignals.timeout(120000),required:true});
  }
 }
 const result=await admin.rpc('publish_authored_post',{p_kind:kind,p_args:args,p_author_locale:locale});
 if(staged.length&&!result.error)await (await import('@/lib/media/store/write-server')).retirePrimaryCopies(admin,staged);
 return result;
}
