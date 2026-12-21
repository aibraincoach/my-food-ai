import 'server-only';
import type {SupabaseClient} from '@supabase/supabase-js';
import {parseFeedCursor,validTimestamp} from '@/lib/posts/feed-cursor';
import {isGroupRepresentative} from '@/lib/meal-groups/reads';
import {readPublicMeals} from './public-read';
import type {SharedCard} from './read';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type PublicCursor={excluded:string[];before:{id:string;eaten_at:string}|null;emittedGroups?:string[]};
export function parsePublicCursor(value:string):PublicCursor{
 try{if(value.length>2048||!/^[A-Za-z0-9_-]+$/.test(value))throw Error();const cursor=JSON.parse(atob(value.replace(/-/g,'+').replace(/_/g,'/'))) as PublicCursor;
  if(!cursor||!Array.isArray(cursor.excluded)||cursor.excluded.length>12||cursor.excluded.some(id=>typeof id!=='string'||!UUID.test(id))||new Set(cursor.excluded).size!==cursor.excluded.length)throw Error();
  if(cursor.emittedGroups!==undefined&&(!Array.isArray(cursor.emittedGroups)||cursor.emittedGroups.length>48||cursor.emittedGroups.some(id=>typeof id!=='string'||!UUID.test(id))||new Set(cursor.emittedGroups).size!==cursor.emittedGroups.length))throw Error();
  if(cursor.before!==null)parseFeedCursor(btoa(JSON.stringify(cursor.before)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,''));
  return{excluded:cursor.excluded,before:cursor.before,...(cursor.emittedGroups?{emittedGroups:cursor.emittedGroups}:{})};
 }catch{throw Error('Invalid public cursor.');}
}
const encodePublicCursor=(cursor:PublicCursor)=>btoa(JSON.stringify(cursor)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
export type PublicFeedPage={cards:(SharedCard&{group?:{id:string;postIds:string[]}})[];
 next:string|null};
/** IDs first, then the existing current-visibility public projection. */
export async function readPublicFeed(db:SupabaseClient,before:string|null=null):Promise<PublicFeedPage>{
 const cursor=before?parsePublicCursor(before):null;
 // Loop batches until at least one representative card is found (or there are no
 // more IDs). The cursor's excluded list stays the first batch's IDs (max 12);
 // before advances past each batch after the personalized first batch.
 let excluded=cursor?.excluded??null, beforeAt=cursor?.before??null, lastNext:PublicFeedPage['next']=null;
 const emittedGroups=new Set(cursor?.emittedGroups??[]);
 for(let pass=0;pass<10;pass++){
  const {data,error}=await db.rpc('public_meal_ids',{p_before_eaten:beforeAt?.eaten_at??null,p_before_id:beforeAt?.id??null,p_limit:12,p_excluded_ids:excluded&&excluded.length?excluded:null});
  if(error)throw Error('Public meals could not be read.');
  if(!Array.isArray(data)||data.length>12||data.some(row=>!row||!UUID.test(row.id)||!validTimestamp(row.eaten_at)||typeof row.has_more!=='boolean')||new Set(data.map(row=>row.id)).size!==data.length)throw Error('Invalid public meal page');
  const selected=data as {id:string;eaten_at:string;has_more:boolean}[];
  if(!selected.length)return{cards:[],next:null};
  // #1810: a group shows once as its first photo's post; other photos in the page are skipped.
  const groupLinks=await readPublicGroupLinks(db,selected.map(row=>row.id));
  const repRows:typeof selected=[];
  for(const row of selected){
   const link=groupLinks.get(row.id);
   if(!link){repRows.push(row);continue;}
   if(emittedGroups.has(link.groupId))continue;
   if(isGroupRepresentative(row.id,groupLinks)){
    emittedGroups.add(link.groupId);
    repRows.push(row);
   }
  }
  const last=selected[selected.length-1]!;
  const nextExcluded=excluded??selected.map(row=>row.id);
  const nextBefore=beforeAt||pass>0?{id:last.id,eaten_at:last.eaten_at}:null;
  const emitted=[...emittedGroups];
  const next=data[0]?.has_more?encodePublicCursor({excluded:nextExcluded,before:nextBefore,...(emitted.length?{emittedGroups:emitted}:{})}):null;
  if(!repRows.length&&next){excluded=nextExcluded;beforeAt=nextBefore;lastNext=next;continue;}
  const needed=[...new Set(repRows.flatMap(row=>groupLinks.get(row.id)?.postIds??[row.id]))];
  const cards=await readPublicMealCards(db,needed);
  const byId=new Map(cards.map(card=>[card.id,card]));
  const merged=repRows.flatMap(row=>{
   const card=byId.get(row.id);if(!card)return [];
   const link=groupLinks.get(row.id);if(!link||link.postIds.length<2)return [card];
   const members=link.postIds.map(id=>byId.get(id)).filter((m):m is SharedCard=>Boolean(m));
   if(members.length<2)return [card];
   return [{...card,caption:members.find(m=>m.caption?.trim())?.caption??card.caption,photos:members.flatMap(m=>m.photos),items:members.flatMap(m=>m.items),group:{id:link.groupId,postIds:link.postIds}}];
  });
  // A meal hidden between the ID read and projection is omitted, never replaced
  // by owner data. Cursor progress uses selected IDs even if a card disappeared.
  return{cards:merged,next};
 }
 return{cards:[],next:lastNext};
}
type PublicGroupLink={groupId:string;postIds:string[]};
async function readPublicGroupLinks(db:SupabaseClient,postIds:string[]):Promise<Map<string,PublicGroupLink>>{
 try{
  const{data,error}=await db.rpc('public_meal_group_links',{p_post_ids:postIds});
  if(error||!Array.isArray(data))return new Map();
  const byGroup=new Map<string,{postId:string;position:number}[]>();
  for(const row of data as {group_id?:unknown;post_id?:unknown;position?:unknown}[]){
   if(typeof row.group_id!=='string'||typeof row.post_id!=='string'||!UUID.test(row.post_id))continue;
   const list=byGroup.get(row.group_id);const item={postId:row.post_id,position:Number(row.position)||0};
   if(list)list.push(item);else byGroup.set(row.group_id,[item]);
  }
  const links=new Map<string,PublicGroupLink>();
  for(const[groupId,list]of byGroup){
   list.sort((a,b)=>a.position-b.position||a.postId.localeCompare(b.postId));
   const ids=list.map(item=>item.postId);
   for(const postId of ids)links.set(postId,{groupId,postIds:ids});
  }
  return links;
 }catch{return new Map();}
}
async function readPublicMealCards(db:SupabaseClient,ids:string[]):Promise<SharedCard[]>{
 const cards:SharedCard[]=[];
 for(let start=0;start<ids.length;start+=12)cards.push(...await readPublicMeals(db,ids.slice(start,start+12)));
 return cards;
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
