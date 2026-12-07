import {abortSignals} from '@/lib/cancellation';
import type {SupabaseClient} from '@supabase/supabase-js';
/** Browser-safe authenticated RPC, also used by live card refreshes.
 * SQL restricts rows to auth.uid() and exposes status only. This module must
 * never import an admin client, environment keys, link hashes or ciphertext.
 * One narrow batch per owning view; raw link secrets never leave SQL.
 */
export async function ownerLinkStatuses(db:SupabaseClient,viewer:string|undefined,rows:readonly {id:string;user_id:string}[]):Promise<Map<string,boolean>>{
 const output=new Map<string,boolean>();
 if(!viewer||!rows.length)return output;
 // Viewer identity is supplied by the already authenticated caller. SQL still
 // independently checks auth.uid(); no extra Auth read belongs on this path.
 const ids=[...new Set(rows.filter(row=>row.user_id===viewer).map(row=>row.id))];
 for(let start=0;start<ids.length;start+=50){
  const {data,error}=await db.rpc('owner_meal_link_status',{p_ids:ids.slice(start,start+50)}).abortSignal(abortSignals.timeout(8000));
  if(error||!Array.isArray(data))throw new Error('Meal sharing status could not be read.');
  for(const row of data){if(typeof row.post_id!=='string'||typeof row.shared_by_link!=='boolean')throw new Error('Invalid sharing status');output.set(row.post_id,row.shared_by_link);}
 }
 return output;
}
