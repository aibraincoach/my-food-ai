import {createClient} from '@/lib/supabase/server';
import {socialSearchQuery} from '@/lib/social/visibility';
const headers={'Cache-Control':'private, no-store'};
const fail=(status:number)=>Response.json({message_code:'unknownFailure'},{status,headers});
export async function GET(request:Request){
 const db=await createClient(),{data:{user}}=await db.auth.getUser();if(!user)return fail(401);
 const query=socialSearchQuery(new URL(request.url).searchParams.get('handle'));if(!query)return fail(400);
 const result=await db.rpc('search_social_people',{p_query:query});
 if(result.error)return fail(result.error.code==='PT429'?429:result.error.code==='22023'?400:503);
 return Response.json({people:result.data??[]},{headers});
}
