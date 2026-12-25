import {readCardData} from './read-card-data';
import type {SupabaseClient} from '@supabase/supabase-js';
import {ioError} from '@/lib/worker/errors';
import {captureZone} from '@/lib/posts/capture-zone';
import type {CardItem} from './card-data';
import type {Locale} from '@/i18n/locales';

/** Validate a stored capture zone. Unlike validZone, a bad stored zone raises
 * instead of falling back: every stored meal is required to carry its zone. */
function storedZone(value:string):string{
 const zone=captureZone(value);
 if(!zone)throw ioError('The card time zone is invalid.',null);
 return zone;
}

/** A shared picture records the day in the capture zone. Keep that first zone on
 * retries and later corrections; live cards continue using the viewing device. */
export async function renderTimeZone(db:SupabaseClient,postId:string):Promise<string>{
 const {data,error,status}=await db.from('posts').select('render_time_zone').eq('id',postId).maybeSingle();
 if(error)throw ioError('The card time zone could not be read.',error,status);
 // Every stored meal records its capture zone (step C backfilled the last 142 legacy
 // meals; new meals are rejected at capture without one). A missing or invalid zone
 // is a defect: never invent one from the worker's machine.
 if(typeof data?.render_time_zone!=='string')throw ioError('The card time zone is missing.',null);
 return storedZone(data.render_time_zone);
}

export async function readStoredCardData(db:SupabaseClient,userId:string,post:{id:string;eaten_at:string;items:CardItem[]},locale:Locale,itemCalories=false){
 const zone=await renderTimeZone(db,post.id);
 return readCardData(db,userId,post,zone,locale,itemCalories);
}
