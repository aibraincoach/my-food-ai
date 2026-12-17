import {optionalRead} from './optional-read';
import {ownerLinkStatuses} from '@/lib/sharing/owner-status';
import {encodeCollectionCursor,type CollectionCursor} from './collection-cursor';
import {viewerPhotoUrl} from '@/lib/posts/feed-photo-url';
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireStoredNutrition, sumNutrition, type NutritionRow } from "@/lib/nutrition/totals";
import type { CardNutritionItem } from "@/components/LiveNutritionCard";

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
  for (let offset = 0;; offset += 200) {
    const { data, error } = await db.from("current_post_items").select("id,post_id,name,portion_grams")
      .in("post_id", postIds).order("id").range(offset, offset + 199);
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
    if (items.length < 200) return output;
  }
}

export const PROFILE_PAGE_SIZE=24;
export type GridPage={posts:GridPost[];next:string|null};
function gridQuery(db:SupabaseClient,userId:string,cursor?:CollectionCursor){
 let query=db.from('posts').select('id,caption,visibility,status,eaten_at,created_at,post_media(id,photo_secret,position,storage_path,kind)').is('deleted_at',null)
  .eq('user_id',userId).order('eaten_at',{ascending:false}).order('id',{ascending:false});
 if(cursor)query=query.or(`eaten_at.lt.${cursor.at},and(eaten_at.eq.${cursor.at},id.lt.${cursor.id})`);
 return query;
}
async function gridRows(db:SupabaseClient,userId:string,rows:GridRow[]):Promise<GridPost[]>{
 const links=await optionalRead('link-status',()=>ownerLinkStatuses(db,userId,rows.map(row=>({id:row.id,user_id:userId}))),new Map<string,boolean>());
 const photos=new Map<string,string>();
 for(const row of rows){const photo=[...row.post_media].filter(media=>media.kind==='photo').sort((a,b)=>a.position-b.position)[0];// The profile grid reads only the signed-in person's own meals, so the reader is the poster.
 const url=photo&&viewerPhotoUrl({owner:userId,viewer:userId,post:row.id,media:photo.id,audience:row.visibility,secret:photo.photo_secret});if(url)photos.set(row.id,url);}
 const needsNutrition=rows.filter(row=>row.status==='ready'&&!photos.has(row.id)).map(row=>row.id);
 const nutrition=await gridNutrition(db,needsNutrition),drinkIds=new Set<string>();
 if(needsNutrition.length){const{data,error}=await db.from('intake_logs').select('post_id').in('post_id',needsNutrition);if(error)throw Error('Profile drink records could not be read.');for(const drink of data??[])if(drink.post_id)drinkIds.add(drink.post_id);}
 return rows.map(row=>{const items=nutrition.get(row.id)??[];return{shared_by_link:links.get(row.id)??false,...(row.visibility?{visibility:row.visibility}:{}),id:row.id,caption:row.caption,status:row.status,eaten_at:row.eaten_at,created_at:row.created_at,photoUrl:photos.get(row.id)??null,items,isDrink:drinkIds.has(row.id),calories:row.status==='ready'&&nutrition.has(row.id)?sumNutrition(items).calories:null};});
}
// One owner-scoped keyset page. The lookahead is never enriched or serialized.
export async function getProfileGrid(db:SupabaseClient,userId:string,cursor?:CollectionCursor):Promise<GridPage>{
 const{data,error}=await gridQuery(db,userId,cursor).limit(PROFILE_PAGE_SIZE+1);if(error)throw Error('Profile posts could not be loaded.');
 const rows=(data??[])as unknown as GridRow[],visible=rows.slice(0,PROFILE_PAGE_SIZE),last=visible.at(-1);
 return{posts:await gridRows(db,userId,visible),next:rows.length>PROFILE_PAGE_SIZE&&last?encodeCollectionCursor({at:last.eaten_at,id:last.id}):null};
}
// About shows one row of recent meals; it does not load the client paginator.
export async function getProfilePreview(db:SupabaseClient,userId:string):Promise<GridPost[]>{
 const{data,error}=await gridQuery(db,userId).limit(3);if(error)throw Error('Profile posts could not be loaded.');return gridRows(db,userId,(data??[])as unknown as GridRow[]);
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
 return count;
}
