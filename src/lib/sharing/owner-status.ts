import 'server-only';
import type {SupabaseClient} from '@supabase/supabase-js';
/** One narrow batch per owning view; raw link hashes/secrets never leave SQL. */
export async function ownerLinkStatuses(db:SupabaseClient,ids:readonly string[]):Promise<Map<string,boolean>>{
 const output=new Map<string,boolean>();
 for(let start=0;start<ids.length;start+=50){
  const {data,error}=await db.rpc('owner_meal_link_status',{p_ids:ids.slice(start,start+50)}).abortSignal(AbortSignal.timeout(8000));
  if(error||!Array.isArray(data))throw new Error('Meal sharing status could not be read.');
  for(const row of data){if(typeof row.post_id!=='string'||typeof row.shared_by_link!=='boolean')throw new Error('Invalid sharing status');output.set(row.post_id,row.shared_by_link);}
 }
 return output;
}
