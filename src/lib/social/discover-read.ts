import 'server-only';
import type {SupabaseClient} from '@supabase/supabase-js';
import {toFeedItems} from '@/lib/posts/feed';
import {encodeFeedCursor,parseFeedCursor} from '@/lib/posts/feed-cursor';
import type {SharedCard} from './read';

export type DiscoverCard=SharedCard&{follow_state:'none'|'pending'};
const PAGE=20;
/** Home's continuation: public meals from people the viewer doesn't follow.
 * read_discover_meals applies audience, screening and example rules; this
 * boundary refuses anything else rather than show it. */
export async function readDiscoverCards(db:SupabaseClient,before?:string):Promise<{cards:DiscoverCard[];next:string|null}>{
 const cursor=before?parseFeedCursor(before):null;
 const {data,error}=await db.rpc('read_discover_meals',{p_before_eaten:cursor?.eaten_at??null,p_before_id:cursor?.id??null,p_limit:PAGE+1});
 if(error)throw Object.assign(new Error('Discover meals could not be read.'),{code:error.code});
 if(!Array.isArray(data)||data.length>PAGE+1)throw new Error('Invalid discover response');
 const rows=(data as DiscoverCard[]).map(card=>{
  if(card.visibility!=='everyone'||card.example===true||(card.follow_state!=='none'&&card.follow_state!=='pending'))throw new Error('Invalid discover response');
  return {...card,items:toFeedItems(card.items).map(item=>({...item,micronutrients:item.micronutrients??[]}))};
 });
 const cards=rows.slice(0,PAGE),last=cards.at(-1);
 return {cards,next:rows.length>PAGE&&last?encodeFeedCursor({id:last.id,eaten_at:last.eaten_at}):null};
}
