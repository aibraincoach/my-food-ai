import 'server-only';
import type {SupabaseClient} from '@supabase/supabase-js';
import {parseFeedCursor,validTimestamp} from '@/lib/posts/feed-cursor';
import {readPublicMeals} from './public-read';
import type {SharedCard} from './read';
import {groupedParts} from './shared-numbers';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PAGE_SIZE=12;
type CardRow={id:string;eaten_at:string;has_more:boolean;group_id:string|null;member_ids:string[]};
type PublicCursor={excluded:string[];before:{id:string;eaten_at:string}|null};
export function parsePublicCursor(value:string):PublicCursor{
 try{
  if(value.length>2048||!/^[A-Za-z0-9_-]+$/.test(value))throw Error();
  const raw=JSON.parse(atob(value.replace(/-/g,'+').replace(/_/g,'/'))) as {excluded?:unknown;before?:unknown;emittedGroups?:unknown};
  const cursor={excluded:raw.excluded,before:raw.before??null};
  if(!cursor||!Array.isArray(cursor.excluded)||cursor.excluded.length>12||cursor.excluded.some(id=>typeof id!=='string'||!UUID.test(id))||new Set(cursor.excluded).size!==cursor.excluded.length)throw Error();
  if(cursor.before!==null)parseFeedCursor(btoa(JSON.stringify(cursor.before)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,''));
  return{excluded:cursor.excluded,before:cursor.before as PublicCursor['before']};
 }catch{throw Error('Invalid public cursor.');}
}
const encodePublicCursor=(cursor:PublicCursor)=>btoa(JSON.stringify(cursor)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
export type PublicFeedPage={cards:(SharedCard&{group?:{id:string;postIds:string[]}})[];
 next:string|null};
function memberIds(value:unknown,id:string):string[]{
 if(!Array.isArray(value)||!value.length||value.some(v=>typeof v!=='string'||!UUID.test(v)))return [id];
 return value as string[];
}
function validCardRow(row:unknown):row is CardRow{
 if(!row||typeof row!=='object')return false;
 const r=row as CardRow;
 return UUID.test(r.id)&&validTimestamp(r.eaten_at)&&typeof r.has_more==='boolean'
  &&(r.group_id===null||(typeof r.group_id==='string'&&UUID.test(r.group_id)))
  &&memberIds(r.member_ids,r.id).includes(r.id);
}
async function readPublicMealCards(db:SupabaseClient,ids:string[]):Promise<SharedCard[]>{
 const starts:number[]=[];
 for(let start=0;start<ids.length;start+=12)starts.push(start);
 const cards:SharedCard[]=[];
 for(let i=0;i<starts.length;i+=4){
  const parts=await Promise.all(starts.slice(i,i+4).map(start=>readPublicMeals(db,ids.slice(start,start+12))));
  for(const part of parts)cards.push(...part);
 }
 return cards;
}
/** One SQL card page, then the existing public projection for those member ids. */
export async function readPublicFeed(db:SupabaseClient,before:string|null=null):Promise<PublicFeedPage>{
 const cursor=before?parsePublicCursor(before):null;
 const excludedIds=cursor?.excluded??null;
 const beforeAt=cursor?.before??null;
 const {data,error}=await db.rpc('public_meal_ids',{p_before_eaten:beforeAt?.eaten_at??null,p_before_id:beforeAt?.id??null,p_limit:PAGE_SIZE,p_excluded_ids:excludedIds&&excludedIds.length?excludedIds:null});
 if(error)throw Error('Public meals could not be read.');
 if(!Array.isArray(data)||data.length>PAGE_SIZE||data.some(row=>!validCardRow(row))||new Set(data.map(row=>(row as CardRow).id)).size!==data.length)throw Error('Invalid public meal page');
 const rows=data as CardRow[];
 if(!rows.length)return{cards:[],next:null};
 const hasMore=rows[0]?.has_more??false;
 const needed=[...new Set(rows.flatMap(row=>memberIds(row.member_ids,row.id)))];
 const loaded=await readPublicMealCards(db,needed);
 const byId=new Map(loaded.map(card=>[card.id,card]));
 const cards=rows.flatMap(row=>{
  const members=memberIds(row.member_ids,row.id).map(id=>byId.get(id)).filter((m):m is SharedCard=>Boolean(m));
  const anchor=byId.get(row.id)??members[0];
  if(!anchor)return [];
  if(!row.group_id||members.length<2)return [anchor];
  return [{...anchor,caption:members.find(m=>m.caption?.trim())?.caption??anchor.caption,...groupedParts(members),group:{id:row.group_id,postIds:memberIds(row.member_ids,row.id)}}];
 });
 const last=rows[rows.length-1]!;
 const pageExcluded=excludedIds??rows.map(row=>row.id);
 const next=hasMore?encodePublicCursor({
  excluded:pageExcluded,
  before:excludedIds?{id:last.id,eaten_at:last.eaten_at}:null,
 }):null;
 return{cards,next};
}
/** The signed-out front page shows the same public meals to every visitor, so one
 * database read per language serves them all inside the window (RT, #1488: reads
 * hold at a million users). Only successful reads are cached; a failure is never
 * stored as a page. #1840: the last good page is kept for a short while, so a
 * failed refresh serves it instead of failing everyone who arrived at that
 * moment; with no last good page the waiting visitors share one more read. The
 * client-side cursor pages stay per-visitor. */
export const PUBLIC_FIRST_PAGE_SHARE_WINDOW_MS=60_000;
export const PUBLIC_FIRST_PAGE_STALE_MS=10*60_000;
const sharedFirstPage=new Map<string,{expires:number;value:PublicFeedPage}>();
const lastGoodFirstPage=new Map<string,{at:number;value:PublicFeedPage}>();
const inflightFirstPage=new Map<string,Promise<PublicFeedPage>>();
export async function readSharedFirstPage(db:SupabaseClient,locale:string):Promise<PublicFeedPage>{
 const now=Date.now();
 const cached=sharedFirstPage.get(locale);
 if(cached&&cached.expires>now)return cached.value;
 // Visitors arriving while the window's read is in flight share that one read;
 // a rejected read is never stored, so the next visitor reads fresh.
 const running=inflightFirstPage.get(locale);
 if(running)return running;
 const read=refreshFirstPage(db,locale).finally(()=>{inflightFirstPage.delete(locale);});
 inflightFirstPage.set(locale,read);
 return read;
}
async function refreshFirstPage(db:SupabaseClient,locale:string):Promise<PublicFeedPage>{
 const keep=(value:PublicFeedPage)=>{
  const at=Date.now();
  sharedFirstPage.set(locale,{expires:at+PUBLIC_FIRST_PAGE_SHARE_WINDOW_MS,value});
  lastGoodFirstPage.set(locale,{at,value});
  return value;
 };
 try{
  return keep(await readPublicFeed(db,null));
 }catch{
  console.error('[public-first-page] refresh failed locale='+locale);
 }
 const last=lastGoodFirstPage.get(locale);
 const age=last?Date.now()-last.at:Infinity;
 if(last&&age<PUBLIC_FIRST_PAGE_STALE_MS){
  console.error('[public-first-page] serving stale page locale='+locale+' age_ms='+age);
  return last.value;
 }
 // No usable last good page (a fresh server, or one older than the stale limit):
 // the visitors already waiting share one more read.
 try{
  return keep(await readPublicFeed(db,null));
 }catch(error){
  console.error('[public-first-page] retry failed locale='+locale);
  throw error;
 }
}
export type FollowSuggestion={handle:string;avatar_url:string|null;photo:SharedCard['photos'][number];last_eaten_at:string|null};
export async function readFollowSuggestions(db:SupabaseClient,shareCode:string|null=null):Promise<FollowSuggestion[]>{
 const {data,error}=await db.rpc('public_follow_suggestions',{p_share_code:shareCode});
 if(error)throw Error('Suggestions could not be read.');
 if(!Array.isArray(data)||data.length>6||data.some(row=>!row||typeof row.handle!=='string'||!row.photo||typeof row.photo.url!=='string'))throw Error('Invalid suggestion response');
 return data.map(({handle,avatar_url,photo,last_eaten_at})=>({handle,avatar_url,photo,last_eaten_at:validTimestamp(last_eaten_at)?last_eaten_at:null}));
}