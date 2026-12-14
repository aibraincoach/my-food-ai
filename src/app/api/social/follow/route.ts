import {createClient} from '@/lib/supabase/server';
import {isFollowAction,socialHandle} from '@/lib/social/visibility';
const fail=(status:number)=>Response.json({message_code:'unknownFailure'},{status,headers:{'Cache-Control':'private, no-store'}});
export async function POST(request:Request){
 const db=await createClient(),{data:{user}}=await db.auth.getUser();if(!user)return fail(401);
 const body=await request.json().catch(()=>null),handle=socialHandle(body?.handle);
 if(!handle||!isFollowAction(body?.action))return fail(400);
 // Both RPCs derive the actor from the cookie's auth.uid(). No actor id is
 // accepted from a browser, and no shared card data enters a write helper.
 const result=body.action==='request'
  ?await db.rpc('request_social_follow',{p_handle:handle})
  :await db.rpc('act_social_follow',{p_handle:handle,p_action:body.action});
 if(result.error)return fail(result.error.code==='22023'?400:result.error.code==='P0002'?404:result.error.code==='42501'?403:503);
 if(result.data===false)return fail(404);
 return Response.json({result:result.data},{headers:{'Cache-Control':'private, no-store'}});
}
