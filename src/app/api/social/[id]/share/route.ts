import {abortSignals} from '@/lib/cancellation';
import {createClient} from '@/lib/supabase/server';
import {isUuid} from '@/lib/posts/items';
const headers={'Cache-Control':'private, no-store'};
export async function GET(_request:Request,{params}:{params:Promise<{id:string}>}){
 const {id}=await params;if(!isUuid(id))return new Response(null,{status:404,headers});
 const db=await createClient(abortSignals.timeout(8000)),{data:{user}}=await db.auth.getUser();if(!user)return new Response(null,{status:401,headers});
 const {data,error}=await db.rpc('meal_share_details',{p_id:id});
 if(error)return new Response(null,{status:503,headers});
 if(!data)return new Response(null,{status:404,headers});
 let status={sharedByLink:false,showName:true};
 if(data.owner){const link=await db.rpc('owner_meal_link_status',{p_ids:[id]});if(link.error||!Array.isArray(link.data))return new Response(null,{status:503,headers});status={sharedByLink:link.data[0]?.shared_by_link===true,showName:link.data[0]?.show_name!==false};}
 return Response.json({...data,...status},{headers});
}
