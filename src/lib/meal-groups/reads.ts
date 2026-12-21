import type {SupabaseClient} from '@supabase/supabase-js';

// Read side of meal groups (#1810 Part 2): every place that lists or counts
// meals shows a group once, as its first photo's post (lowest position), with
// the group's member post ids in photo order. Each photo stays its own post.

export interface MealGroupLink {
 groupId:string;
 /** Member post ids ordered by position; the first is the representative. */
 postIds:string[];
}

export interface MealGroupMembership {
 postId:string;
 groupId:string;
 position:number;
}

/** Map every member post id to its group. Pure; used by readers and tests. */
export function mealGroupLinks(members:MealGroupMembership[]):Map<string,MealGroupLink>{
 const byGroup=new Map<string,MealGroupMembership[]>();
 for(const row of members){
  const list=byGroup.get(row.groupId);
  if(list)list.push(row);else byGroup.set(row.groupId,[row]);
 }
 const links=new Map<string,MealGroupLink>();
 for(const [groupId,list] of byGroup){
  list.sort((a,b)=>a.position-b.position||a.postId.localeCompare(b.postId));
  const postIds=list.map(row=>row.postId);
  for(const row of list)links.set(row.postId,{groupId,postIds});
 }
 return links;
}

/** True when this post is the one card that stands for its group. */
export function isGroupRepresentative(postId:string,links:Map<string,MealGroupLink>):boolean{
 const link=links.get(postId);
 return !link||link.postIds[0]===postId;
}

/** Earliest group member present in this batch; falls back to the nominal representative. */
export function groupStandInPostId(link:MealGroupLink,visiblePostIds:Set<string>):string{
 if(visiblePostIds.has(link.postIds[0]))return link.postIds[0];
 return link.postIds.find(id=>visiblePostIds.has(id))??link.postIds[0];
}

type GroupPostRow={group_id:string;post_id:string;position:number};
const memberships=(rows:unknown):MealGroupMembership[]=>Array.isArray(rows)
 ?(rows as GroupPostRow[]).map(row=>({postId:row.post_id,groupId:row.group_id,position:Number(row.position)||0}))
 :[];

/**
 * Read the groups that include any of the given posts (service role or the
 * owner's client). A failed or unavailable read shows the posts separately:
 * it can never lose a meal or count it twice.
 */
const LINK_CHUNK=80;
const LINK_PAGE=1000;

function logMealGroupLinksFailure(reason:string,detail?:unknown):void{
 try{console.error('Meal group links could not be read.',{reason,detail});}
 catch{/* Logging cannot change feed rendering. */}
}

export async function readMealGroupLinks(db:SupabaseClient,postIds:string[]):Promise<Map<string,MealGroupLink>>{
 if(!postIds.length)return new Map();
 try{
  const touched:GroupPostRow[]=[];
  for(let start=0;start<postIds.length;start+=LINK_CHUNK){
   const slice=postIds.slice(start,start+LINK_CHUNK);
   const first=await db.from('meal_group_posts').select('group_id,post_id,position').in('post_id',slice).range(0,LINK_PAGE-1);
   if(first.error){logMealGroupLinksFailure('touch',first.error);return new Map();}
   touched.push(...(first.data as GroupPostRow[]));
  }
  const groupIds=[...new Set(memberships(touched).map(row=>row.groupId))];
  if(!groupIds.length)return new Map();
  const members:GroupPostRow[]=[];
  for(let g=0;g<groupIds.length;g+=LINK_CHUNK){
   const slice=groupIds.slice(g,g+LINK_CHUNK);
   for(let offset=0;;offset+=LINK_PAGE){
    const all=await db.from('meal_group_posts').select('group_id,post_id,position').in('group_id',slice)
      .order('group_id').order('position').order('post_id').range(offset,offset+LINK_PAGE-1);
    if(all.error){logMealGroupLinksFailure('members',all.error);return new Map();}
    const rows=(all.data??[])as GroupPostRow[];
    members.push(...rows);
    if(rows.length<LINK_PAGE)break;
   }
  }
  return mealGroupLinks(memberships(members));
 }catch(err){
  logMealGroupLinksFailure('exception',err);
  return new Map();
 }
}

/**
 * Group link for a meal page viewer (owner, follower or signed-out public):
 * uses the public-safe RPC, which reveals a group only when every member is
 * ready, undeleted and visible to the caller. A failed read shows the post alone.
 */
export async function readVisibleMealGroupLink(db:SupabaseClient,postId:string):Promise<MealGroupLink|null>{
 try{
  const {data,error}=await db.rpc('public_meal_group_links',{p_post_ids:[postId]});
  if(error||!Array.isArray(data))return null;
  const rows=(data as {group_id?:unknown;post_id?:unknown;position?:unknown}[]).flatMap(row=>{
   if(typeof row.group_id!=='string'||typeof row.post_id!=='string')return [];
   return [{groupId:row.group_id,postId:row.post_id,position:Number(row.position)||0}];
  });
  return mealGroupLinks(rows).get(postId)??null;
 }catch{return null;}
}
