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

function normalizeMemberCard(card:SharedCard,postId:string):SharedCard|null{
 return card.id===postId?{...card,items:toFeedItems(card.items as CardNutritionItem[]).map(item=>({...item,micronutrients:item.micronutrients??[]}))}:null;
}

async function readMemberCards(db:SupabaseClient,postIds:string[]):Promise<Map<string,SharedCard>>{
 const wanted=[...new Set(postIds.filter(id=>uuid.test(id)))];
 const out=new Map<string,SharedCard>();
 if(!wanted.length)return out;
 try{
  for(let start=0;start<wanted.length;start+=40){
   const chunk=wanted.slice(start,start+40);
   const{data,error}=await db.rpc('read_social_cards_for_posts',{p_post_ids:chunk});
   if(error||!Array.isArray(data))continue;
   for(const raw of data){
    const card=raw as SharedCard;
    if(typeof card?.id!=='string')continue;
    const normalized=normalizeMemberCard(card,card.id);
    if(normalized)out.set(card.id,normalized);
   }
  }
 }catch{/* Optional enrichment; missing members drop out of the grouped card. */}
 return out;
}

async function readMemberCard(db:SupabaseClient,postId:string):Promise<SharedCard|null>{
 return (await readMemberCards(db,[postId])).get(postId)??null;
}

export async function groupSocialCards(db:SupabaseClient,cards:SharedCard[]):Promise<SharedCard[]>{
 if(!cards.length)return cards;
 const links=await readLinks(db,cards.map(card=>card.id));
 if(!links.size)return cards;
 const byId=new Map(cards.map(card=>[card.id,card]));
 const readMember=async(id:string):Promise<boolean>=>{
  if(byId.has(id))return true;
  const member=await readMemberCard(db,id);
  if(member)byId.set(id,member);
  return Boolean(member);
 };
 // For a group whose representative is not in this batch (it may be filtered out,
 // e.g. needs_input), find its earliest readable member; only that member shows the
 // group, so a group spanning batches appears once and is never lost.
 const standIn=new Map<string,string>();
 const uniqueByGroup=new Map<string,GroupLink>();
 for(const link of links.values()) if(!uniqueByGroup.has(link.groupId))uniqueByGroup.set(link.groupId,link);
 for(const link of uniqueByGroup.values()){
  if(byId.has(link.postIds[0]))continue;
  for(const id of link.postIds){if(await readMember(id)){standIn.set(link.groupId,id);break;}}
 }
 const shownId=(link:GroupLink)=>byId.has(link.postIds[0])?link.postIds[0]:standIn.get(link.groupId);
 const needed=[...new Set(cards.flatMap(card=>{const link=links.get(card.id);return link&&shownId(link)===card.id?link.postIds:[];}))].filter(id=>!byId.has(id));
 for(const [id,member] of await readMemberCards(db,needed)) byId.set(id,member);
 return cards.flatMap(card=>{
  const link=links.get(card.id);
  if(!link)return [card];
  if(shownId(link)!==card.id)return [];
  const members=link.postIds.map(id=>byId.get(id)).filter((member):member is SharedCard=>Boolean(member));
  if(members.length<2)return [card];
  return [{...card,caption:members.find(member=>member.caption?.trim())?.caption??card.caption,photos:members.flatMap(member=>member.photos),items:members.flatMap(member=>member.items),group:{id:link.groupId,postIds:link.postIds}}];
 });
}
