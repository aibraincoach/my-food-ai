import 'server-only';
import type {SupabaseClient} from '@supabase/supabase-js';
import {saveFirstHandle} from './first-profile';

export class InitialProfileFailure extends Error {}
/** userId comes from a verified session; the chosen handle is only validated input. */
export async function ensureInitialProfile(db:SupabaseClient,userId:string,handle:unknown):Promise<{created:boolean}> {
 const {data,error}=await db.from('profiles').select('id').eq('id',userId).maybeSingle();
 if(error)throw new InitialProfileFailure('Your handle could not be saved. Try again.');
 if(data)return {created:false};
 // Signup and choose-handle share normalization, uniqueness and write failures.
 const failure=await saveFirstHandle(db,userId,typeof handle==='string'?handle:'');
 if(failure)throw new InitialProfileFailure(failure);
 return {created:true};
}
