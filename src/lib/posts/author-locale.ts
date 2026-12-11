import 'server-only';
import {cookies} from 'next/headers';
import {resolveLocale,type Locale} from '@/i18n/locales';
import type {SupabaseClient} from '@supabase/supabase-js';

/** Creation follows request.ts's cookie/Accept-Language rule, never shell layout. */
export async function requestAuthorLocale(request:Request):Promise<Locale>{
 return resolveLocale((await cookies()).get('lang')?.value,request.headers.get('accept-language'));
}
export function publishAuthoredPost(admin:SupabaseClient,kind:'upload_reserve'|'upload_publish'|'food'|'drink'|'copy'|'agent',args:Record<string,unknown>,locale:Locale){
 return admin.rpc('publish_authored_post',{p_kind:kind,p_args:args,p_author_locale:locale});
}
