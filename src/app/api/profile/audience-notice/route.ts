import {createClient} from '@/lib/supabase/server';
import {abortSignals} from '@/lib/cancellation';
import {isMealVisibility} from '@/lib/social/visibility';
const headers={'Cache-Control':'private, no-store'};
const fail=(status:number)=>Response.json({message_code:'unknownFailure'},{status,headers});
export async function GET(request:Request){
 const audience=new URL(request.url).searchParams.get('audience');if(audience!==null&&!isMealVisibility(audience))return fail(400);
 const db=await createClient(abortSignals.timeout(8000)),{data:{user},error}=await db.auth.getUser();if(error||!user)return fail(401);
 const [profile,notice]=await Promise.all([db.from('profiles').select('default_visibility').eq('id',user.id).maybeSingle(),db.from('public_audience_notices').select('user_id').eq('user_id',user.id).maybeSingle()]);
 if(profile.error||notice.error||!profile.data||!isMealVisibility(profile.data.default_visibility))return fail(503);
 return Response.json({needed:(audience??profile.data.default_visibility)==='everyone'&&!notice.data,acknowledged:Boolean(notice.data)},{headers});
}
export async function POST(request:Request){
 if(!request.headers.get('content-type')?.startsWith('application/json'))return fail(415);
 const body=await request.json().catch(()=>null);if(body?.shown!==true)return fail(400);
 const db=await createClient(abortSignals.timeout(8000)),{data:{user},error}=await db.auth.getUser();if(error||!user)return fail(401);
 const result=await db.rpc('acknowledge_public_audience_notice');if(result.error||result.data!==true)return fail(503);
 return Response.json({acknowledged:true},{headers});
}
