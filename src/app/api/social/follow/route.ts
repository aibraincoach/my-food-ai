import {after} from 'next/server';
import {createClient} from '@/lib/supabase/server';
import {createAdminClient} from '@/lib/supabase/admin';
import {sendFollowNotices} from '@/lib/social/follow-notice';
import {isFollowAction,isFollowBack,socialHandle} from '@/lib/social/visibility';
const fail=(status:number)=>Response.json({message_code:'unknownFailure'},{status,headers:{'Cache-Control':'private, no-store'}});
export async function POST(request:Request){
 const db=await createClient(),{data:{user}}=await db.auth.getUser();if(!user)return fail(401);
 const body=await request.json().catch(()=>null),handle=socialHandle(body?.handle);
 // #2018: follow_back is what the button said. A page from before it sends none and keeps the plain approval.
 const answersCard=body?.action==='approve'&&'follow_back' in body;
 if(!handle||!isFollowAction(body?.action)||(answersCard&&body.follow_back!==null&&!isFollowBack(body.follow_back)))return fail(400);
 // Both RPCs derive the actor from the cookie's auth.uid(). No actor id is
 // accepted from a browser, and no shared card data enters a write helper.
 const result=answersCard?await db.rpc('approve_follow',{p_handle:handle,p_follow_back:body.follow_back})
  :body.action==='follow_back'?await db.rpc('follow_back',{p_handle:handle})
  :body.action==='request'
  ?await db.rpc('request_social_follow',{p_handle:handle})
  :await db.rpc('act_social_follow',{p_handle:handle,p_action:body.action});
 if(result.error)return fail(result.error.code==='22023'?400:result.error.code==='P0002'?404:result.error.code==='42501'?403:503);
 if(result.data===false)return fail(404);
 if(result.data==='pending'||result.data==='approved_and_requested')after(()=>sendFollowNotices(createAdminClient(),user.id));
 return Response.json({result:result.data},{headers:{'Cache-Control':'private, no-store'}});
}
