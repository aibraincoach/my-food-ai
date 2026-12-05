import {createClient} from '@/lib/supabase/server';
import {isMealVisibility} from '@/lib/social/visibility';
const fail=(status:number)=>Response.json({message_code:'unknownFailure'},{status,headers:{'Cache-Control':'private, no-store'}});
export async function PATCH(request:Request){
 const db=await createClient(),{data:{user}}=await db.auth.getUser();if(!user)return fail(401);
 const body=await request.json().catch(()=>null);
 if(body?.setting==='default_visibility'){
  if(!isMealVisibility(body.value)||typeof body.apply_earlier!=='boolean')return fail(400);
  if(body.apply_earlier){
   const result=await db.rpc('apply_my_meal_visibility',{p_visibility:body.value});
   if(result.error)return fail(503);
   return Response.json({visibility:body.value,changed:result.data},{headers:{'Cache-Control':'private, no-store'}});
  }
  const result=await db.from('profiles').update({default_visibility:body.value}).eq('id',user.id).select('id').maybeSingle();
  if(result.error)return fail(503);if(!result.data)return fail(404);
  return Response.json({default_visibility:body.value},{headers:{'Cache-Control':'private, no-store'}});
 }
 return fail(400);
}

export async function GET(){
 const db=await createClient(),{data:{user}}=await db.auth.getUser();if(!user)return fail(401);
 const result=await db.from('profiles').select('default_visibility').eq('id',user.id).maybeSingle();
 if(result.error)return fail(503);if(!result.data)return fail(404);
 return Response.json({default_visibility:result.data.default_visibility},{headers:{'Cache-Control':'private, no-store'}});
}
