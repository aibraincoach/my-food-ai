import type {SupabaseClient} from '@supabase/supabase-js';
import {abortSignals} from '@/lib/cancellation';

/** False only when it is certain that this account never chose a handle. Moving on inside the app skips the middleware's own check (#1738). */
export async function hasHandle(client:SupabaseClient,userId:string):Promise<boolean>{
 try{const {data,error}=await client.from('profiles').select('id').eq('id',userId).abortSignal(abortSignals.timeout(3000)).maybeSingle();return Boolean(error||data);}
 catch{return true;}
}
