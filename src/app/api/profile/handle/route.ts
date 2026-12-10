import {isAuthSessionMissingError} from '@supabase/supabase-js';
import {createClient} from '@/lib/supabase/server';
import {changeMyHandle} from '@/lib/profile/handle';
const headers={'Cache-Control':'private, no-store'};
const fail=(status:number,message_code:string)=>Response.json({message_code},{status,headers});
export async function PATCH(request:Request){
 try{
  const db=await createClient(),{data:{user},error}=await db.auth.getUser();
  if(error){
   if(isAuthSessionMissingError(error)||error.status===401||['bad_jwt','session_not_found','session_expired','refresh_token_not_found'].includes(error.code??''))return fail(401,'handleSignedOut');
   return fail(503,'handleFailure');
  }
  if(!user)return fail(401,'handleSignedOut');
  if(user.is_anonymous!==false)return fail(403,'handleForbidden');
  const body=await request.json().catch(()=>null);
  if(!body||typeof body!=='object'||Array.isArray(body)||!Object.hasOwn(body,'handle')||Object.keys(body).some(k=>!['handle','user_id'].includes(k)))return fail(400,'handleInvalid');
  if(Object.hasOwn(body,'user_id')&&body.user_id!==user.id)return fail(403,'handleForbidden');
  const result=await changeMyHandle(db,user.id,body.handle);
  if(!result.ok){
   const codes={invalid:['handleInvalid',400],taken:['handleTaken',409],unchanged:['handleUnchanged',409],forbidden:['handleForbidden',403],unavailable:['handleFailure',503]} as const;
   const [code,status]=codes[result.reason];return fail(status,code);
  }
  return Response.json({handle:result.handle,message_code:'handleChanged'},{headers});
 }catch{return fail(503,'handleFailure');}
}
