import {optionalRead} from './optional-read';
import {ownerLinkStatuses} from '@/lib/sharing/owner-status';
import {encodeCollectionCursor,type CollectionCursor} from './collection-cursor';
import {viewerPhotoUrl} from '@/lib/posts/feed-photo-url';
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireStoredNutrition, sumNutrition, type NutritionRow } from "@/lib/nutrition/totals";
import type { CardNutritionItem } from "@/components/LiveNutritionCard";
import {isGroupRepresentative,LINK_CHUNK,readMealGroupLinks,type MealGroupLink} from "@/lib/meal-groups/reads";
import {eatenMicros} from '@/lib/posts/feed';

export interface GridPost {
  shared_by_link?:boolean;
  visibility?:import('@/lib/social/visibility').MealVisibility;
  id: string;
  caption: string;
  status: string;
  eaten_at: string;
  created_at: string;
  photoUrl: string | null;
  calories: number | null;
  items: CardNutritionItem[];
  isDrink: boolean;
  /** #1810: this tile stands for a group of photos taken as one meal. */
  group?: {id:string;postIds:string[]};
}
interface GridRow {
  visibility?:import('@/lib/social/visibility').MealVisibility;
  id: string; caption: string; status: string; eaten_at: string; created_at: string;
  post_media: { id: string; photo_secret?: string | null; position: number; storage_path: string; kind: "photo" | "card" }[];
}
interface GridItem { id: string; post_id: string; name: string; portion_grams: string | number | null }
const NUTRITION_COLUMNS = "post_item_id,calories,protein_g,carbs_g,fat_g,fibre_g,sugar_g,sodium_mg,micronutrients,source_ref";

// Read current rows for an entire page, then nutrition in bounded batches. No
// generated card bitmap is used as a source for the numbers shown in the grid.
async function gridNutrition(db: SupabaseClient, postIds: string[]): Promise<Map<string, CardNutritionItem[]>> {
  const output = new Map<string, CardNutritionItem[]>(postIds.map(id => [id, []]));
  if (!postIds.length) return output;
  // A grouped page can carry many member posts; keep each URL bounded.
  for (let groupStart = 0; groupStart < postIds.length; groupStart += 80) {
    const ids = postIds.slice(groupStart, groupStart + 80);
    for (let offset = 0;; offset += 200) {
      const { data, error } = await db.from("current_post_items").select("id,post_id,name,portion_grams")
        .in("post_id", ids).order("id").range(offset, offset + 199);
      if (error) throw new Error("Profile nutrition items could not be read.");
      const items = (data ?? []) as GridItem[];
      for (let start = 0; start < items.length; start += 100) {
        const chunk = items.slice(start, start + 100);
        const { data: nutrition, error: nutritionError } = await db.from("item_nutrition").select(NUTRITION_COLUMNS).in("post_item_id", chunk.map(item => item.id));
        if (nutritionError) throw new Error("Profile nutrition could not be read.");
        const byId = new Map((nutrition as NutritionRow[] | null ?? []).map(row => [row.post_item_id, row]));
        for (const item of chunk) {
          const row = byId.get(item.id);
          const normalized = row ? requireStoredNutrition(row) : null;
          output.get(item.post_id)?.push({ name: item.name, portion_grams: item.portion_grams,
            calories: normalized?.calories ?? null, protein_g: normalized?.protein_g ?? null,
            carbs_g: normalized?.carbs_g ?? null, fat_g: normalized?.fat_g ?? null,
            fibre_g: normalized?.fibre_g ?? null, sugar_g: normalized?.sugar_g ?? null, sodium_mg: normalized?.sodium_mg ?? null });
        }
      }
      if (items.length < 200) break;
    }
  }
  return output;
}

export const PROFILE_PAGE_SIZE=24;
export type GridPage={posts:GridPost[];next:string|null};
function gridQuery(db:SupabaseClient,userId:string,cursor?:CollectionCursor){
 let query=db.from('posts').select('id,caption,visibility,status,eaten_at,created_at,post_media(id,photo_secret,position,storage_path,kind)').is('deleted_at',null)
  .eq('user_id',userId).order('eaten_at',{ascending:false}).order('id',{ascending:false});
 if(cursor)query=query.or(`eaten_at.lt.${cursor.at},and(eaten_at.eq.${cursor.at},id.lt.${cursor.id})`);
 return query;
}
function mergeGridGroup(row:GridRow,post:GridPost,link:MealGroupLink|undefined,byId:Map<string,GridPost>):GridPost{
 if(!link||link.postIds.length<2)return post;
 const members=link.postIds.map(id=>byId.get(id)).filter((member):member is GridPost=>Boolean(member));
 if(members.length<2)return post;
 const items=members.flatMap(member=>member.items);
 const ready=members.some(member=>member.status==='ready');
 return{...post,caption:members.find(member=>member.caption?.trim())?.caption??post.caption,photoUrl:post.photoUrl??members.find(member=>member.photoUrl)?.photoUrl??null,items,isDrink:members.some(member=>member.isDrink),calories:ready?sumNutrition(items).calories:null,group:{id:link.groupId,postIds:link.postIds}};
}
async function gridRows(db:SupabaseClient,userId:string,rows:GridRow[],groupLinks:Map<string,MealGroupLink>=new Map()):Promise<GridPost[]>{
 const links=await optionalRead('link-status',()=>ownerLinkStatuses(db,userId,rows.map(row=>({id:row.id,user_id:userId}))),new Map<string,boolean>());
 const photos=new Map<string,string>();
 for(const row of rows){const photo=[...row.post_media].filter(media=>media.kind==='photo').sort((a,b)=>a.position-b.position)[0];// The profile grid reads only the signed-in person's own meals, so the reader is the poster.
 const url=photo&&viewerPhotoUrl({owner:userId,viewer:userId,post:row.id,media:photo.id,audience:row.visibility,secret:photo.photo_secret});if(url)photos.set(row.id,url);}
 const groupedIds=new Set([...groupLinks.values()].flatMap(link=>link.postIds));
 const needsNutrition=rows.filter(row=>row.status==='ready'&&(!photos.has(row.id)||groupedIds.has(row.id))).map(row=>row.id);
 const nutrition=await gridNutrition(db,needsNutrition),drinkIds=new Set<string>();
 if(needsNutrition.length){for(let start=0;start<needsNutrition.length;start+=80){const{data,error}=await db.from('intake_logs').select('post_id').in('post_id',needsNutrition.slice(start,start+80));if(error)throw Error('Profile drink records could not be read.');for(const drink of data??[])if(drink.post_id)drinkIds.add(drink.post_id);}}
 const built=new Map(rows.map(row=>{const items=nutrition.get(row.id)??[];const post:GridPost={shared_by_link:links.get(row.id)??false,...(row.visibility?{visibility:row.visibility}:{}),id:row.id,caption:row.caption,status:row.status,eaten_at:row.eaten_at,created_at:row.created_at,photoUrl:photos.get(row.id)??null,items,isDrink:drinkIds.has(row.id),calories:row.status==='ready'&&nutrition.has(row.id)?sumNutrition(items).calories:null};return [row.id,post] as const;}));
 const byId=new Map(built);
 return rows.map(row=>{const post=byId.get(row.id)!;return mergeGridGroup(row,post,groupLinks.get(row.id),byId);});
}
// One owner-scoped keyset page. The lookahead is never enriched or serialized.
async function gridPage(db:SupabaseClient,userId:string,limit:number,cursor?:CollectionCursor,lookahead=true):Promise<{rows:GridRow[];reps:GridRow[];links:Map<string,MealGroupLink>;more:boolean;hasMoreReps:boolean;nextRaw:CollectionCursor|null}>{
 const fetchLimit=limit+(lookahead?1:0);
 const repRows:GridRow[]=[];const raw=new Map<string,GridRow>();const links=new Map<string,MealGroupLink>();
 const emittedGroups=new Set<string>();
 const pendingGroups=new Map<string,{row:GridRow;link:MealGroupLink;position:number}>();
 let rawCursor=cursor;
 let passes=0;
 let exhausted=false;
 while(repRows.length<=limit&&passes++<20){
  const{data,error}=await gridQuery(db,userId,rawCursor).limit(fetchLimit);if(error)throw Error('Profile posts could not be loaded.');
  const batch=(data??[])as unknown as GridRow[];if(!batch.length){exhausted=true;break;}
  for(const row of batch)raw.set(row.id,row);
  const batchLinks=await readMealGroupLinks(db,batch.map(row=>row.id));
  for(const[postId,link]of batchLinks)links.set(postId,link);
  for(const row of batch){
   const link=links.get(row.id);
   if(!link){repRows.push(row);continue;}
   if(isGroupRepresentative(row.id,links)){
    if(!emittedGroups.has(link.groupId)){emittedGroups.add(link.groupId);repRows.push(row);}
    continue;
   }
   const position=link.postIds.indexOf(row.id);
   const seen=pendingGroups.get(link.groupId);
   if(!seen||position<seen.position)pendingGroups.set(link.groupId,{row,link,position});
  }
  if(!lookahead||batch.length<fetchLimit){exhausted=true;break;}
  const last=batch.at(-1)!;rawCursor={at:last.eaten_at,id:last.id};
 }
 const candidates=[...pendingGroups.entries()].filter(([groupId])=>!emittedGroups.has(groupId));
 if(candidates.length){
  const candidateIds=[...new Set(candidates.flatMap(([,entry])=>entry.link.postIds))];
  const visible=new Set<string>();
  for(let start=0;start<candidateIds.length;start+=80){
   const chunk=candidateIds.slice(start,start+80);
   const{data,error}=await db.from('posts').select('id').in('id',chunk).eq('user_id',userId).is('deleted_at',null);
   if(error)throw Error('Profile posts could not be loaded.');
   for(const row of(data??[])as {id:string}[])visible.add(row.id);
  }
  for(const[groupId,entry]of candidates){
   const earliestVisible=entry.link.postIds.find(id=>visible.has(id));
   if(!earliestVisible||earliestVisible!==entry.row.id)continue;
   emittedGroups.add(groupId);
   repRows.push(entry.row);
  }
  repRows.sort((a,b)=>{const left=eatenMicros(b.eaten_at),right=eatenMicros(a.eaten_at);return left===right?b.id.localeCompare(a.id):left>right?1:-1;});
 }
 const page=repRows.slice(0,limit);
 const memberIds=[...new Set(page.flatMap(row=>links.get(row.id)?.postIds??[]))].filter(id=>!raw.has(id));
 for(let start=0;start<memberIds.length;start+=LINK_CHUNK){
  const chunk=memberIds.slice(start,start+LINK_CHUNK);
  const{data,error}=await db.from('posts').select('id,caption,visibility,status,eaten_at,created_at,post_media(id,photo_secret,position,storage_path,kind)').is('deleted_at',null).eq('user_id',userId).in('id',chunk);
  if(error)throw Error('Profile posts could not be loaded.');
  for(const row of(data??[])as unknown as GridRow[])raw.set(row.id,row);
 }
 const pageIds=new Set(page.map(row=>row.id));const memberSet=new Set(page.flatMap(row=>links.get(row.id)?.postIds??[]));
 const hasMoreReps=repRows.length>limit;
 const capped=lookahead&&!exhausted&&Boolean(rawCursor);
 return{rows:[...raw.values()].filter(row=>pageIds.has(row.id)||memberSet.has(row.id)),reps:page,links,more:lookahead&&(hasMoreReps||capped),hasMoreReps,nextRaw:capped&&rawCursor&&rawCursor!==cursor?rawCursor:null};
}
export async function getProfileGrid(db:SupabaseClient,userId:string,cursor?:CollectionCursor):Promise<GridPage>{
 const{rows,reps,links,more,hasMoreReps,nextRaw}=await gridPage(db,userId,PROFILE_PAGE_SIZE,cursor);
 const built=await gridRows(db,userId,rows,links);const byId=new Map(built.map(post=>[post.id,post]));
 const posts=reps.flatMap(row=>{const post=byId.get(row.id);return post?[post]:[]});
 const last=reps.at(-1);
 const next=!more?null:(hasMoreReps&&last?encodeCollectionCursor({at:last.eaten_at,id:last.id}):nextRaw?encodeCollectionCursor(nextRaw):null);
 return{posts,next};
}
// About shows one row of recent meals; it does not load the client paginator.
export async function getProfilePreview(db:SupabaseClient,userId:string):Promise<GridPost[]>{
 const out:GridPost[]=[];let cursor:CollectionCursor|undefined;
 for(let pass=0;pass<30&&out.length<3;pass++){
  const need=3-out.length;
  const{rows,reps,links,more,hasMoreReps,nextRaw}=await gridPage(db,userId,need,cursor,false);
  const built=await gridRows(db,userId,rows,links);const byId=new Map(built.map(post=>[post.id,post]));
  for(const row of reps){
   const post=byId.get(row.id);
   if(post)out.push(post);
   if(out.length>=3)break;
  }
  if(out.length>=3||(!more&&!hasMoreReps))break;
  const last=reps.at(-1);
  cursor=hasMoreReps&&last?{at:last.eaten_at,id:last.id}:nextRaw??undefined;
  if(!cursor)break;
 }
 return out.slice(0,3);
}

// A readiness row contains only posts columns. Re-enrich one owned tile rather
// than substituting that row for its joined media and nutrition DTO.
export async function getProfileGridPost(db:SupabaseClient,userId:string,id:string):Promise<GridPost|null>{
 const{data,error}=await gridQuery(db,userId).eq('id',id).limit(1);
 if(error)throw Error('Profile post could not be loaded.');
 return (await gridRows(db,userId,(data??[])as unknown as GridRow[]))[0]??null;
}

// SocialSettings applies to every owned undeleted meal, not just this page or
// social_counts' ready-only subset. Preserve the old full-grid count semantics.
export async function getProfileGridCount(db:SupabaseClient,userId:string):Promise<number>{
 const{count,error}=await db.from('posts').select('id',{count:'exact',head:true}).is('deleted_at',null).eq('user_id',userId);
 if(error||!Number.isSafeInteger(count)||count===null||count<0)throw Error('Profile meal count could not be read.');
 let grouped=0;
 const{data,error:reductionError}=await db.rpc('profile_meal_group_count_reduction',{p_user_id:userId});
 if(reductionError){
  console.error('[profile-grid-count] group reduction failed code='+String(reductionError.code??''));
  throw new Error('Profile meal count could not be read.');
 }
 if(!Number.isSafeInteger(data)||data<0)throw new Error('Profile meal count could not be read.');
 grouped=data;
 return Math.max(0,count-grouped);
}
