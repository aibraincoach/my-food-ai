import type {SupabaseClient} from '@supabase/supabase-js';
import {normalizeHandle} from '@/lib/auth/handle';
export type HandleFailure='invalid'|'taken'|'unchanged'|'forbidden'|'unavailable';
export async function changeMyHandle(db:SupabaseClient,userId:string,input:unknown):Promise<{ok:true;handle:string}|{ok:false;reason:HandleFailure}>{
 const handle=normalizeHandle(input);
 if(!handle)return {ok:false,reason:'invalid'};
 const current=await db.from('profiles').select('handle').eq('id',userId).maybeSingle();
 if(current.error)return {ok:false,reason:'unavailable'};
 if(!current.data||typeof current.data.handle!=='string')return {ok:false,reason:'forbidden'};
 if(current.data.handle.toLowerCase()===handle.toLowerCase())return {ok:false,reason:'unchanged'};
 // Owner-session RLS and a compare-and-swap protect against foreign writes and
 // concurrent edits. The database's existing handle uniqueness remains final.
 const result=await db.from('profiles').update({handle}).eq('id',userId).eq('handle',current.data.handle).select('handle').maybeSingle();
 if(result.error)return {ok:false,reason:result.error.code==='23505'?'taken':result.error.code==='42501'?'forbidden':'unavailable'};
 if(result.data?.handle!==handle)return {ok:false,reason:'unavailable'};
 return {ok:true,handle};
}
