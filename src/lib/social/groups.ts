import type {SupabaseClient} from '@supabase/supabase-js';
import {toFeedItems,type CardNutritionItem} from '@/lib/posts/feed';
import type {SharedCard} from './read';

// #1810 Part 2: signed-in social lists show a group once, as its first photo's
// card. A failed or unavailable group read shows the cards separately.

type GroupLink={groupId:string;postIds:string[]};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function readLinks(db:SupabaseClient,ids:string[]):Promise<Map<string,GroupLink>>{
 try{
  const{data,error}=await db.rpc('public_meal_group_links',{p_post_ids:ids});
  if(error||!Array.isArray(data))return new Map();
  const byGroup=new Map<string,{postId:string;position:number}[]>();
  for(const row of data as {group_id?:unknown;post_id?:unknown;position?:unknown}[]){
   if(typeof row.group_id!=='string'||typeof row.post_id!=='string'||!uuid.test(row.post_id))continue;
   const item={postId:row.post_id,position:Number(row.position)||0};
   const list=byGroup.get(row.group_id);if(list)list.push(item);else byGroup.set(row.group_id,[item]);
  }
  const links=new Map<string,GroupLink>();
  for(const[groupId,list]of byGroup){
   list.sort((a,b)=>a.position-b.position||a.postId.localeCompare(b.postId));
   const postIds=list.map(item=>item.postId);
   for(const postId of postIds)links.set(postId,{groupId,postIds});
  }
  return links;
 }catch{return new Map();}
}

async function readMemberCard(db:SupabaseClient,postId:string):Promise<SharedCard|null>{
 try{
  const{data,error}=await db.rpc('read_social_cards',{p_post_id:postId,p_before_eaten:null,p_before_id:null,p_limit:1});
  if(error||!Array.isArray(data)||!data.length)return null;
  const card=data[0] as SharedCard;
  return card.id===postId?{...card,items:toFeedItems(card.items as CardNutritionItem[]).map(item=>({...item,micronutrients:item.micronutrients??[]}))}:null;
 }catch{return null;}
}

export async function groupSocialCards(db:SupabaseClient,cards:SharedCard[]):Promise<SharedCard[]>{
 if(!cards.length)return cards;
 const links=await readLinks(db,cards.map(card=>card.id));
 if(!links.size)return cards;
 const byId=new Map(cards.map(card=>[card.id,card]));
 // Only groups whose representative is on this page are shown; fetch their missing members in parallel.
 const needed=[...new Set(cards.flatMap(card=>{const link=links.get(card.id);return link&&link.postIds[0]===card.id?link.postIds:[];}))].filter(id=>!byId.has(id));
 const fetched=await Promise.all(needed.map(async id=>[id,await readMemberCard(db,id)] as const));
 for(const [id,member] of fetched) if(member)byId.set(id,member);
 return cards.flatMap(card=>{
  const link=links.get(card.id);
  if(!link)return [card];
  if(link.postIds[0]!==card.id)return [];
  const members=link.postIds.map(id=>byId.get(id)).filter((member):member is SharedCard=>Boolean(member));
  if(members.length<2)return [card];
  return [{...card,caption:members.find(member=>member.caption?.trim())?.caption??card.caption,photos:members.flatMap(member=>member.photos),items:members.flatMap(member=>member.items),group:{id:link.groupId,postIds:link.postIds}}];
 });
}
