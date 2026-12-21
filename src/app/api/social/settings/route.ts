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
 if(body?.setting==='meal_groups'){
  if(typeof body.value?.suggestions!=='boolean'||typeof body.value?.notify!=='boolean')return fail(400);
  const result=await db.rpc('set_meal_group_settings',{p_suggestions:body.value.suggestions,p_notify:body.value.notify});
  if(result.error||result.data!==true)return fail(503);
  return Response.json({group_suggestions_enabled:body.value.suggestions,group_notify:body.value.notify},{headers:{'Cache-Control':'private, no-store'}});
 }
 return fail(400);
}

const groupProfileCode=(code:string|undefined)=>code==='42703'||code==='PGRST204';
export async function GET(){
 const db=await createClient(),{data:{user}}=await db.auth.getUser();if(!user)return fail(401);
 const result=await db.from('profiles').select('default_visibility,group_suggestions_enabled,group_notify').eq('id',user.id).maybeSingle();
 if(result.error){
  if(!groupProfileCode(result.error.code))return fail(503);
  const fallback=await db.from('profiles').select('default_visibility').eq('id',user.id).maybeSingle();
  if(fallback.error||!fallback.data)return fail(503);
  return Response.json({default_visibility:fallback.data.default_visibility},{headers:{'Cache-Control':'private, no-store'}});
 }
 if(!result.data)return fail(404);
 return Response.json({default_visibility:result.data.default_visibility,group_suggestions_enabled:result.data.group_suggestions_enabled,group_notify:result.data.group_notify},{headers:{'Cache-Control':'private, no-store'}});
}
