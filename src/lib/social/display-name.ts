import type {SupabaseClient} from '@supabase/supabase-js';
export const DISPLAY_NAME_MAX_LENGTH=80;
export function parseDisplayName(value:unknown):{ok:true;value:string|null}|{ok:false}{
 if(value===null)return {ok:true,value:null};
 if(typeof value!=='string')return {ok:false};
 const name=value.trim();
 if([...name].length>DISPLAY_NAME_MAX_LENGTH||/[\u0000-\u001f\u007f-\u009f\u061c\u200e-\u200f\u202a-\u202e\u2066-\u2069\u2028\u2029]/.test(name))return {ok:false};
 return {ok:true,value:name||null};
}
export function storedDisplayName(value:unknown):value is string|null{
 const parsed=parseDisplayName(value);return parsed.ok&&parsed.value===value;
}
/** Owner is the authenticated DB session, never a request-supplied account id. */
export async function saveMyDisplayName(db:SupabaseClient,input:unknown):Promise<
 {ok:true;displayName:string|null}|{ok:false;reason:'invalid'|'missing'|'forbidden'|'unavailable'}>{
 const parsed=parseDisplayName(input);if(!parsed.ok)return {ok:false,reason:'invalid'};
 const result=await db.rpc('set_my_display_name',{p_name:parsed.value});
 if(result.error)return {ok:false,reason:result.error.code==='23514'?'invalid':result.error.code==='P0002'?'missing':result.error.code==='42501'?'forbidden':'unavailable'};
 if(!result.data||!storedDisplayName(result.data.display_name)||result.data.display_name!==parsed.value)return {ok:false,reason:'unavailable'};
 return {ok:true,displayName:result.data.display_name};
}
