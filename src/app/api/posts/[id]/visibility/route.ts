import {createClient} from '@/lib/supabase/server';
import {isUuid} from '@/lib/posts/items';
import {isMealVisibility} from '@/lib/social/visibility';
const fail=(status:number)=>Response.json({message_code:'unknownFailure'},{status,headers:{'Cache-Control':'private, no-store'}});
// The owner may inspect privacy while analysis is queued, failed or needs input.
export async function GET(_request:Request,{params}:{params:Promise<{id:string}>}){
 const db=await createClient(),{data:{user}}=await db.auth.getUser();if(!user)return fail(401);
 const {id}=await params;if(!isUuid(id))return fail(404);
 const result=await db.from('posts').select('id,visibility').eq('id',id).eq('user_id',user.id).is('deleted_at',null).maybeSingle();
 if(result.error)return fail(503);if(!result.data)return fail(404);
 return Response.json(result.data,{headers:{'Cache-Control':'private, no-store'}});
}
export async function PATCH(request:Request,{params}:{params:Promise<{id:string}>}){
 const db=await createClient(),{data:{user}}=await db.auth.getUser();if(!user)return fail(401);
 const {id}=await params;if(!isUuid(id))return fail(404);
 const body=await request.json().catch(()=>null);if(!isMealVisibility(body?.visibility))return fail(400);
 const result=await db.from('posts').update({visibility:body.visibility})
  .eq('id',id).eq('user_id',user.id).is('deleted_at',null).select('id,visibility').maybeSingle();
 if(result.error)return fail(503);if(!result.data)return fail(404);
 return Response.json(result.data,{headers:{'Cache-Control':'private, no-store'}});
}
