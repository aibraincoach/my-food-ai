import 'server-only';
import {abortSignals} from '@/lib/cancellation';
import {createAdminClient} from '@/lib/supabase/admin';
import {isUuid} from '@/lib/posts/items';
import {newAttributionToken,attributionHash,parseAttributionCookie} from './attribution';
import type{SupabaseClient}from'@supabase/supabase-js';
export type AttributionTarget={kind:'meal'|'profile';id:string;private:boolean};
export async function issueAttributionToken(sharer:string,target:AttributionTarget,signal:AbortSignal,db:SupabaseClient=createAdminClient(signal)){
 if(!isUuid(sharer)||!isUuid(target.id)||!['meal','profile'].includes(target.kind)||typeof target.private!=='boolean'||target.kind==='profile'&&target.private)throw Error('Invalid attribution target');
 signal.throwIfAborted();const token=newAttributionToken();
 const {data,error}=await db.rpc('issue_share_attribution_token',{p_sharer:sharer,p_hash:await attributionHash(token),p_kind:target.kind,p_target:target.id,p_private:target.private}).abortSignal(signal);
 signal.throwIfAborted();if(error)throw Error('Attribution unavailable');
 if(data==='limited')return{status:'limited'} as const;
 if(data==='missing')return{status:'missing'} as const;
 if(data!=='issued')throw Error('Invalid attribution response');
 return{status:'issued',token} as const;
}
export async function issueProfileAttribution(sharer:string,handle:string,signal:AbortSignal,db:SupabaseClient=createAdminClient(signal)){
 const {data,error}=await db.from('profiles').select('id').eq('handle',handle).abortSignal(signal).maybeSingle();
 if(error)throw Error('Attribution unavailable');
 if(!data)return {status:'missing'} as const;
 return issueAttributionToken(sharer,{kind:'profile',id:data.id,private:false},signal,db);
}
export async function captureAttribution(viewer:string,hash:unknown,signal:AbortSignal,db:SupabaseClient=createAdminClient(signal)):Promise<'captured'|'already'|'ignored'|'pending'>{
 const pending=parseAttributionCookie(hash);if(!isUuid(viewer)||!pending)return'ignored';
 signal.throwIfAborted();const {data,error}=await db.rpc('capture_share_attribution',{p_viewer:viewer,p_hash:pending.hash,p_private_hash:pending.privateHash}).abortSignal(signal);
 signal.throwIfAborted();if(error||!['captured','already','ignored','pending'].includes(data))throw Error('Attribution unavailable');
 return data;
}
export type AttributedSharer={id:string;handle:string;avatar_url:string|null;shared_link:true};
/** Caller passes its verified viewer id. Only this narrow current-privacy DTO
 * may be composed into the drawn follow suggestions; never the token or hash. */
export async function readAttributedSharer(viewer:string,signal?:AbortSignal):Promise<AttributedSharer|null>{
 if(!isUuid(viewer))throw Error('Invalid viewer');
 const budget=abortSignals.scope(signal?[signal]:[],3000);
 try{budget.signal.throwIfAborted();const{data,error}=await createAdminClient(budget.signal).rpc('read_attributed_sharer',{p_viewer:viewer}).abortSignal(budget.signal);
  budget.signal.throwIfAborted();if(error)throw Error('Shared suggestion could not be read');
  if(data===null)return null;
  if(!data||!isUuid(data.id)||typeof data.handle!=='string'||!data.handle||data.handle.length>80||!(data.avatar_url===null||typeof data.avatar_url==='string'&&/^\/a\/[a-f0-9-]+_[A-Za-z0-9_-]+\.webp$/.test(data.avatar_url))||data.shared_link!==true)throw Error('Invalid shared suggestion');
  return{id:data.id,handle:data.handle,avatar_url:data.avatar_url,shared_link:true};
 }catch{throw Error('Shared suggestion could not be read');}finally{budget.dispose();}
}
