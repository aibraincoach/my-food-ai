import {createAdminClient} from '@/lib/supabase/admin';
import {NextResponse} from 'next/server';
import {createClient} from '@/lib/supabase/server';
import {isUuid} from '@/lib/posts/items';
import {savedName} from '@/lib/posts/saved';
type Context={params:Promise<{id:string}>};
export async function PATCH(request:Request,{params}:Context){const db=await createClient();const{data:{user}}=await db.auth.getUser();if(!user)return NextResponse.json({message_code: "route_ac6a88b19530"},{status:401});const{id}=await params;if(!isUuid(id))return NextResponse.json({message_code: "route_dbcfc10324bb"},{status:404});try{const body=await request.json();const name=savedName(body?.name);const{data,error}=await createAdminClient().from('saved_meals').update({name}).eq('id',id).eq('user_id',user.id).select('id').maybeSingle();if(error||!data)throw new Error();return NextResponse.json({id,name});}catch{return NextResponse.json({message_code: "route_bf5997202973"},{status:400});}}
export async function DELETE(_request:Request,{params}:Context){const db=await createClient();const{data:{user}}=await db.auth.getUser();if(!user)return NextResponse.json({message_code: "route_ac6a88b19530"},{status:401});const{id}=await params;if(!isUuid(id))return NextResponse.json({message_code: "route_dbcfc10324bb"},{status:404});const{error}=await db.from('saved_meals').delete().eq('id',id).eq('user_id',user.id);return error?NextResponse.json({message_code: "route_f0795b5bc286"},{status:503}):NextResponse.json({ok:true});}
