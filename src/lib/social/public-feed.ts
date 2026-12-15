import 'server-only';
import type {SupabaseClient} from '@supabase/supabase-js';
import {parseFeedCursor,validTimestamp} from '@/lib/posts/feed-cursor';
import {readPublicMeals} from './public-read';
import type {SharedCard} from './read';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type PublicCursor={excluded:string[];before:{id:string;eaten_at:string}|null};
export function parsePublicCursor(value:string):PublicCursor{
 try{if(value.length>2048||!/^[A-Za-z0-9_-]+$/.test(value))throw Error();const cursor=JSON.parse(atob(value.replace(/-/g,'+').replace(/_/g,'/'))) as PublicCursor;
  if(!cursor||!Array.isArray(cursor.excluded)||cursor.excluded.length>12||cursor.excluded.some(id=>typeof id!=='string'||!UUID.test(id))||new Set(cursor.excluded).size!==cursor.excluded.length)throw Error();
  if(cursor.before!==null)parseFeedCursor(btoa(JSON.stringify(cursor.before)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,''));
  return{excluded:cursor.excluded,before:cursor.before};
 }catch{throw Error('Invalid public cursor.');}
}
const encodePublicCursor=(cursor:PublicCursor)=>btoa(JSON.stringify(cursor)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
export type PublicFeedPage={cards:SharedCard[];next:string|null};
/** IDs first, then the existing current-visibility public projection. */
export async function readPublicFeed(db:SupabaseClient,before:string|null=null):Promise<PublicFeedPage>{
 const cursor=before?parsePublicCursor(before):null;
 const {data,error}=await db.rpc('public_meal_ids',{p_before_eaten:cursor?.before?.eaten_at??null,p_before_id:cursor?.before?.id??null,p_limit:12,p_excluded_ids:cursor?.excluded??null});
 if(error)throw Error('Public meals could not be read.');
 if(!Array.isArray(data)||data.length>12||data.some(row=>!row||!UUID.test(row.id)||!validTimestamp(row.eaten_at)||typeof row.has_more!=='boolean')||new Set(data.map(row=>row.id)).size!==data.length)throw Error('Invalid public meal page');
 const selected=data as {id:string;eaten_at:string;has_more:boolean}[];
 const cards=await readPublicMeals(db,selected.map(row=>row.id));
 const byId=new Map(cards.map(card=>[card.id,card]));
 const last=selected.at(-1);
 // A meal hidden between the ID read and projection is omitted, never replaced
 // by owner data. Cursor progress uses selected IDs even if a card disappeared.
 return{cards:selected.flatMap(row=>byId.has(row.id)?[byId.get(row.id)!]:[]),next:last&&data[0]?.has_more?encodePublicCursor({excluded:cursor?.excluded??selected.map(row=>row.id),before:cursor?{id:last.id,eaten_at:last.eaten_at}:null}):null};
}
/** The signed-out front page shows the same public meals to every visitor, so one
 * database read per language serves them all inside the window (RT, #1488: reads
 * hold at a million users). Only successful reads are cached; a failure is never
 * served to the next visitor. The client-side cursor pages stay per-visitor. */
export const PUBLIC_FIRST_PAGE_SHARE_WINDOW_MS=60_000;
const sharedFirstPage=new Map<string,{expires:number;value:PublicFeedPage}>();
const inflightFirstPage=new Map<string,Promise<PublicFeedPage>>();
export async function readSharedFirstPage(db:SupabaseClient,locale:string):Promise<PublicFeedPage>{
 const cached=sharedFirstPage.get(locale);
 if(cached&&cached.expires>Date.now())return cached.value;
 // Visitors arriving while the window's read is in flight share that one read;
 // a rejected read is never cached, so the next visitor reads fresh.
 const running=inflightFirstPage.get(locale);
 if(running)return running;
 const read=readPublicFeed(db,null).then(value=>{
  sharedFirstPage.set(locale,{expires:Date.now()+PUBLIC_FIRST_PAGE_SHARE_WINDOW_MS,value});
  return value;
 }).finally(()=>{inflightFirstPage.delete(locale);});
 inflightFirstPage.set(locale,read);
 return read;
}
export type FollowSuggestion={handle:string;avatar_url:string|null;photo:SharedCard['photos'][number];last_eaten_at:string|null};
export async function readFollowSuggestions(db:SupabaseClient,shareCode:string|null=null):Promise<FollowSuggestion[]>{
 const {data,error}=await db.rpc('public_follow_suggestions',{p_share_code:shareCode});
 if(error)throw Error('Suggestions could not be read.');
 if(!Array.isArray(data)||data.length>6||data.some(row=>!row||typeof row.handle!=='string'||!row.photo||typeof row.photo.url!=='string'))throw Error('Invalid suggestion response');
 return data.map(({handle,avatar_url,photo,last_eaten_at})=>({handle,avatar_url,photo,last_eaten_at:validTimestamp(last_eaten_at)?last_eaten_at:null}));
}
