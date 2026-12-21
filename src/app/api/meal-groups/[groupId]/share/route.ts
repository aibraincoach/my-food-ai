import {abortSignals} from '@/lib/cancellation';
import {createClient} from '@/lib/supabase/server';
import {createAdminClient} from '@/lib/supabase/admin';
import {isUuid} from '@/lib/posts/items';
const headers={'Cache-Control':'private, no-store'};
export async function GET(_request:Request,{params}:{params:Promise<{groupId:string}>}){
 const {groupId}=await params;if(!isUuid(groupId))return new Response(null,{status:404,headers});
 const db=await createClient(abortSignals.timeout(8000)),{data:{user}}=await db.auth.getUser();if(!user)return new Response(null,{status:401,headers});
 const {data,error}=await db.rpc('meal_group_share_details',{p_group_id:groupId});
 if(error)return new Response(null,{status:503,headers});
 if(!data)return new Response(null,{status:404,headers});
 // meal_group_share_details already verified the caller owns this group (g.user_id=auth.uid());
 // the cipher read is service-role only, so use the admin client after that check.
 const link=await createAdminClient(abortSignals.timeout(8000)).rpc('owner_meal_group_link_cipher',{p_group_id:groupId,p_user_id:user.id});
 if(link.error)return new Response(null,{status:503,headers});
 const status={sharedByLink:link.data?.enabled===true,showName:link.data?.show_name!==false};
 return Response.json({...data,...status},{headers});
}
