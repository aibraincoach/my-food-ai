import 'server-only';
import type {SupabaseClient} from '@supabase/supabase-js';
import {parseFeedCursor,validTimestamp} from '@/lib/posts/feed-cursor';
import {isGroupRepresentative} from '@/lib/meal-groups/reads';
import {readPublicMeals} from './public-read';
import type {SharedCard} from './read';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PAGE_SIZE=12;
type IdRow={id:string;eaten_at:string;has_more:boolean};
type PublicCursor={excluded:string[];before:{id:string;eaten_at:string}|null};
export function parsePublicCursor(value:string):PublicCursor{
 try{if(value.length>2048||!/^[A-Za-z0-9_-]+$/.test(value))throw Error();const raw=JSON.parse(atob(value.replace(/-/g,'+').replace(/_/g,'/'))) as PublicCursor&{emittedGroups?:unknown};
  if(raw.emittedGroups!==undefined&&raw.emittedGroups!==null)throw Error();
  const cursor={excluded:raw.excluded,before:raw.before};
  if(!cursor||!Array.isArray(cursor.excluded)||cursor.excluded.length>12||cursor.excluded.some(id=>typeof id!=='string'||!UUID.test(id))||new Set(cursor.excluded).size!==cursor.excluded.length)throw Error();
  if(cursor.before!==null)parseFeedCursor(btoa(JSON.stringify(cursor.before)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,''));
  return{excluded:cursor.excluded,before:cursor.before};
 }catch{throw Error('Invalid public cursor.');}
}
const encodePublicCursor=(cursor:PublicCursor)=>btoa(JSON.stringify(cursor)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
export type PublicFeedPage={cards:(SharedCard&{group?:{id:string;postIds:string[]}})[];
 next:string|null};
function sortIdRows(rows:IdRow[]):IdRow[]{
 return[...rows].sort((a,b)=>{
  const left=Date.parse(a.eaten_at),right=Date.parse(b.eaten_at);
  return left===right?b.id.localeCompare(a.id):left>right?-1:1;
 });
}
async function readPublicVisibleIds(db:SupabaseClient,ids:string[]):Promise<Set<string>>{
 const visible=new Set<string>();
 for(let start=0;start<ids.length;start+=12){
  const chunk=ids.slice(start,start+12);
  if(!chunk.length)continue;
  try{
   const cards=await readPublicMeals(db,chunk);
   for(const card of cards)visible.add(card.id);
  }catch{/* hidden or invalid — treat as not publicly visible */}
 }
 return visible;
}
/** IDs first, then the existing current-visibility public projection. */
export async function readPublicFeed(db:SupabaseClient,before:string|null=null):Promise<PublicFeedPage>{
 const cursor=before?parsePublicCursor(before):null;
 const excluded=cursor?.excluded??null,beforeAt=cursor?.before??null;
 let lastNext:PublicFeedPage['next']=null;
 const links=new Map<string,PublicGroupLink>();
 let repRows:IdRow[]=[];
 const emittedGroups=new Set<string>();
 const pendingGroups=new Map<string,{row:IdRow;link:PublicGroupLink;position:number}>();
 let excludedIds=excluded,beforeCursor=beforeAt;
 const pageNextFromRows=(rows:IdRow[],fallback:PublicFeedPage['next'])=>{
  const sorted=sortIdRows(rows);
  if(sorted.length<=PAGE_SIZE)return fallback;
  const twelfth=sorted[PAGE_SIZE-1]!;
  return encodePublicCursor({excluded:sorted.slice(0,PAGE_SIZE).map(row=>row.id),before:{id:twelfth.id,eaten_at:twelfth.eaten_at}});
 };
 const buildPage=async(rows:IdRow[],pageNext:PublicFeedPage['next'])=>{
  const page=sortIdRows(rows).slice(0,PAGE_SIZE);
  const needed=[...new Set(page.flatMap(row=>links.get(row.id)?.postIds??[row.id]))];
  const cards=await readPublicMealCards(db,needed);
  const byId=new Map(cards.map(card=>[card.id,card]));
  const merged=page.flatMap(row=>{
   const card=byId.get(row.id);if(!card)return [];
   const link=links.get(row.id);if(!link||link.postIds.length<2)return [card];
   const members=link.postIds.map(id=>byId.get(id)).filter((m):m is SharedCard=>Boolean(m));
   if(members.length<2)return [card];
   return [{...card,caption:members.find(m=>m.caption?.trim())?.caption??card.caption,photos:members.flatMap(m=>m.photos),items:members.flatMap(m=>m.items),group:{id:link.groupId,postIds:link.postIds}}];
  });
  return{cards:merged,next:pageNext};
 };
 const promotePending=async()=>{
  const candidates=[...pendingGroups.entries()].filter(([groupId])=>!emittedGroups.has(groupId));
  if(!candidates.length)return;
  const candidateIds=[...new Set(candidates.flatMap(([,entry])=>entry.link.postIds))];
  const visible=await readPublicVisibleIds(db,candidateIds);
  for(const[groupId,entry]of candidates){
   const repId=entry.link.postIds[0]!;
   if(visible.has(repId))continue;
   const earliestVisible=entry.link.postIds.find(id=>visible.has(id));
   if(!earliestVisible||earliestVisible!==entry.row.id)continue;
   emittedGroups.add(groupId);
   pendingGroups.delete(groupId);
   repRows.push(entry.row);
  }
  repRows=sortIdRows(repRows);
 };
 for(let pass=0;pass<10;pass++){
  const {data,error}=await db.rpc('public_meal_ids',{p_before_eaten:beforeCursor?.eaten_at??null,p_before_id:beforeCursor?.id??null,p_limit:PAGE_SIZE,p_excluded_ids:excludedIds&&excludedIds.length?excludedIds:null});
  if(error)throw Error('Public meals could not be read.');
  if(!Array.isArray(data)||data.length>PAGE_SIZE||data.some(row=>!row||!UUID.test(row.id)||!validTimestamp(row.eaten_at)||typeof row.has_more!=='boolean')||new Set(data.map(row=>row.id)).size!==data.length)throw Error('Invalid public meal page');
  const selected=data as IdRow[];
  if(!selected.length)return repRows.length?buildPage(repRows,null):{cards:[],next:null};
  const hasMore=selected[0]?.has_more??false;
  const batchLinks=await readPublicGroupLinks(db,selected.map(row=>row.id));
  for(const[postId,link]of batchLinks)links.set(postId,link);
  // Groups dedupe by representative (postIds[0]) and pending promotion when the rep
  // is public but not in this batch yet — never by a growing cursor-side id list.
  for(const row of selected){
   const link=links.get(row.id);
   if(!link){repRows.push(row);continue;}
   if(isGroupRepresentative(row.id,links)){
    if(!emittedGroups.has(link.groupId)){emittedGroups.add(link.groupId);repRows.push(row);}
    pendingGroups.delete(link.groupId);
    continue;
   }
   const position=link.postIds.indexOf(row.id);
   const seen=pendingGroups.get(link.groupId);
   if(!seen||position<seen.position)pendingGroups.set(link.groupId,{row,link,position});
  }
  await promotePending();
  const last=selected[selected.length-1]!;
  const nextExcluded=excludedIds??selected.map(row=>row.id);
  const nextBefore=beforeCursor||pass>0?{id:last.id,eaten_at:last.eaten_at}:null;
  const next=hasMore?encodePublicCursor({excluded:nextExcluded,before:nextBefore}):null;
  lastNext=next;
  if(!repRows.length&&next){excludedIds=nextExcluded;beforeCursor=nextBefore;lastNext=next;continue;}
  let waitForRepresentative=false;
  if(pendingGroups.size){
   const repIds=[...new Set([...pendingGroups.entries()].filter(([groupId])=>!emittedGroups.has(groupId)).map(([,entry])=>entry.link.postIds[0]!))];
   if(repIds.length){
    const repVisible=await readPublicVisibleIds(db,repIds);
    waitForRepresentative=repIds.some(repId=>repVisible.has(repId));
   }
  }
  if(repRows.length&&(repRows.length>=PAGE_SIZE||!hasMore||waitForRepresentative))return buildPage(repRows,pageNextFromRows(repRows,next));
  if(repRows.length<PAGE_SIZE&&next){excludedIds=nextExcluded;beforeCursor=nextBefore;continue;}
  if(!repRows.length)return{cards:[],next:lastNext};
 }
 return repRows.length?buildPage(repRows,pageNextFromRows(repRows,lastNext)):{cards:[],next:lastNext};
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