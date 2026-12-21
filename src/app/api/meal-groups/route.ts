import {createClient} from '@/lib/supabase/server';
import {groupMeals,joinMealGroup,removeMealFromGroup,splitMealGroup} from '@/lib/meal-groups/index';
import {ackMealGroupAutoJoin,answerGroupQuestion,dayGroupSuggestion,dismissGroupSuggestion,suggestAfterPhoto} from '@/lib/meal-groups/suggest';
import {validZone} from '@/lib/posts/days';
import {isUuid} from '@/lib/posts/items';
import {authRedirectOrigin} from '@/lib/auth/redirect-origin';

const headers={'Cache-Control':'private, no-store'};
const fail=(status:number,reason?:string)=>Response.json({ok:false,reason:reason??'unavailable'},{status,headers});

/** Owner-only suggestion for one post (after posting) or for an older day's page. */
export async function GET(request:Request){
 if(request.headers.get('sec-fetch-site')==='cross-site')return fail(403,'forbidden');
 const origin=request.headers.get('origin');
 if(origin&&!authRedirectOrigin(origin))return fail(403,'forbidden');
 const db=await createClient(),{data:{user}}=await db.auth.getUser();
 if(!user||user.is_anonymous===true)return fail(401);
 const params=new URL(request.url).searchParams;
 const zone=validZone(params.get('tz')??undefined);
 const day=params.get('day');
 if(day!==null){
  const result=await dayGroupSuggestion(db,day,zone);
  return result.ok?Response.json(result,{headers}):fail(result.reason==='invalid'?400:result.reason==='not_found'?404:503,result.ok===false?result.reason:undefined);
 }
 const postId=params.get('postId');
 if(!postId||!isUuid(postId))return fail(400,'invalid');
 const result=await suggestAfterPhoto(db,postId,zone);
 return result.ok?Response.json(result,{headers}):fail(result.reason==='invalid'?400:result.reason==='not_found'?404:503,result.ok===false?result.reason:undefined);
}

/** Owner-only group actions: group, join, remove one, split, dismiss, answer. */
export async function POST(request:Request){
 // Same trusted-origin check as the other data-changing routes.
 const origin=request.headers.get('origin');
 if(!origin||!authRedirectOrigin(origin)||request.headers.get('sec-fetch-site')==='cross-site')return fail(403,'forbidden');
 const db=await createClient(),{data:{user}}=await db.auth.getUser();
 if(!user||user.is_anonymous===true)return fail(401);
 const body=await request.json().catch(()=>null);
 if(!body||typeof body!=='object'||Array.isArray(body)||typeof body.action!=='string')return fail(400,'invalid');
 const zone=validZone(typeof body.timeZone==='string'?body.timeZone:undefined);
 let result;
 switch(body.action){
  case 'group':{
   if(!Array.isArray(body.postIds)||body.postIds.some((id:unknown)=>typeof id!=='string'||!isUuid(id)))return fail(400,'invalid');
   result=await groupMeals(db,user.id,body.postIds as string[],zone);break;
  }
  case 'join':{
   if(typeof body.groupId!=='string'||!isUuid(body.groupId)||typeof body.postId!=='string'||!isUuid(body.postId))return fail(400,'invalid');
   result=await joinMealGroup(db,user.id,body.groupId,body.postId,zone);break;
  }
  case 'remove':{
   if(typeof body.postId!=='string'||!isUuid(body.postId))return fail(400,'invalid');
   result=await removeMealFromGroup(db,user.id,body.postId);break;
  }
  case 'split':{
   if(typeof body.groupId!=='string'||!isUuid(body.groupId))return fail(400,'invalid');
   result=await splitMealGroup(db,user.id,body.groupId,zone);break;
  }
  case 'dismiss':{
   if(typeof body.anchorPostId!=='string'||!isUuid(body.anchorPostId))return fail(400,'invalid');
   const dismissed=await dismissGroupSuggestion(db,body.anchorPostId);
   return dismissed.ok?Response.json({ok:true},{headers}):fail(dismissed.reason==='not_found'?404:503,dismissed.reason);
  }
  case 'answer':{
   if(typeof body.anchorPostId!=='string'||!isUuid(body.anchorPostId))return fail(400,'invalid');
   return (await answerGroupQuestion(db,body.anchorPostId))?Response.json({ok:true},{headers}):Response.json({ok:true,answered:false},{headers});
  }
  case 'ackAutoJoin':{
   if(typeof body.postId!=='string'||!isUuid(body.postId))return fail(400,'invalid');
   return (await ackMealGroupAutoJoin(db,body.postId))?Response.json({ok:true},{headers}):fail(503);
  }
  default:return fail(400,'invalid');
 }
 if(!result.ok)return fail(result.reason==='invalid'?400:result.reason==='not_found'?404:result.reason==='conflict'?409:503,result.reason);
 return Response.json(result,{headers});
}
