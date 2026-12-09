import 'server-only';
import {versionedPublicPhotoUrl} from '@/lib/posts/versioned-public-photo-url';
import type {SupabaseClient} from '@supabase/supabase-js';
import {toFeedItems} from '@/lib/posts/feed';
import type {SharedCard} from './read';

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** One current-visibility projection for detail and the future front-page batch.
 * No owner table read, caller-supplied user id, or cross-request content cache. */
export async function readPublicMeals(db:SupabaseClient,ids:readonly string[]):Promise<SharedCard[]>{
 if(ids.length>20||ids.some(id=>!UUID.test(id)))throw new Error('Invalid public meal page');
 if(!ids.length)return [];
 const requested=ids.map(id=>id.toLowerCase());
 const {data,error}=await db.rpc('read_public_meals',{p_ids:[...new Set(requested)]});
 if(error)throw new Error('Public meals could not be read.');
 if(!Array.isArray(data)||data.length>ids.length)throw new Error('Invalid public meal response');
 return (data as SharedCard[]).map(card=>{
  if(!requested.includes(card.id)||card.visibility!=='everyone')throw new Error('Invalid public meal response');
  return {...card,photos:card.photos.map(photo=>({...photo,url:versionedPublicPhotoUrl(photo.url)})),items:toFeedItems(card.items).map(item=>({...item,micronutrients:item.micronutrients??[]}))};
 });
}
