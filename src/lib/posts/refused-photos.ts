import type {SupabaseClient} from '@supabase/supabase-js';
import {abortSignals} from '@/lib/cancellation';
import {optionalRead} from './optional-read';
/** #2019: the reader's own photos that others aren't shown, by meal. A failed read says nothing and never hides a meal. */
export function readRefusedPhotos(db:SupabaseClient,viewer:string|undefined,posts:readonly string[]):Promise<Map<string,string[]>>{
 if(!viewer||!posts.length)return Promise.resolve(new Map());
 return optionalRead('refused-photos',async()=>{
  const {data,error}=await db.rpc('own_refused_photos',{p_posts:posts}).abortSignal(abortSignals.timeout(8000));if(error)throw error;
  const found=new Map<string,string[]>();
  for(const row of (data??[]) as {post_id:string;media_id:string}[])found.set(row.post_id,[...found.get(row.post_id)??[],row.media_id]);
  return found;
 },new Map<string,string[]>());
}
