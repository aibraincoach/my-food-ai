import {createClient} from '@/lib/supabase/server';
import {socialHandle} from '@/lib/social/visibility';
const headers={'Cache-Control':'private, no-store'};
const fail=(status:number)=>Response.json({message_code:'unknownFailure'},{status,headers});
export async function GET(request:Request){
 const db=await createClient(),{data:{user}}=await db.auth.getUser();if(!user)return fail(401);
 const handle=socialHandle(new URL(request.url).searchParams.get('handle'));if(!handle)return fail(400);
 const result=await db.rpc('find_social_person',{p_handle:handle});if(result.error)return fail(503);
 return Response.json({person:result.data?.[0]??null},{headers});
}
