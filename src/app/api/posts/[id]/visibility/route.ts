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
 // #1810: changing visibility on a grouped meal changes every photo in it, all or none.
 const result=await db.rpc('set_meal_visibility',{p_post_id:id,p_visibility:body.visibility});
 if(result.error)return fail(result.error.code==='42501'?404:result.error.code==='22023'?400:503);
 if(!result.data||typeof result.data!=='object')return fail(404);
 return Response.json({id:(result.data as {id:string}).id,visibility:(result.data as {visibility:string}).visibility},{headers:{'Cache-Control':'private, no-store'}});
}
