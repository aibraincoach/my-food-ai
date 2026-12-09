import {createClient} from '@/lib/supabase/server';
import {saveMyDisplayName} from '@/lib/social/display-name';
const headers={'Cache-Control':'private, no-store'};
const fail=(status:number)=>Response.json({message_code:'unknownFailure'},{status,headers});
export async function PATCH(request:Request){
 const db=await createClient(),{data:{user},error}=await db.auth.getUser();
 if(error||!user)return fail(401);
 const body=await request.json().catch(()=>null);
 if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).length!==1||!Object.hasOwn(body,'display_name'))return fail(400);
 const saved=await saveMyDisplayName(db,body.display_name);
 if(!saved.ok)return fail(saved.reason==='invalid'?400:saved.reason==='missing'?404:saved.reason==='forbidden'?403:503);
 return Response.json({display_name:saved.displayName},{headers});
}
