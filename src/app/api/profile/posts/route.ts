import {NextResponse} from 'next/server';
import {createClient} from '@/lib/supabase/server';
import {getProfileGrid} from '@/lib/posts/grid';
import {parseCollectionCursor,type CollectionCursor} from '@/lib/posts/collection-cursor';
export async function GET(request:Request){
 const params=new URL(request.url).searchParams;let cursor:CollectionCursor|undefined;
 try{if(params.has('cursor'))cursor=parseCollectionCursor(params.get('cursor')!);}catch{return NextResponse.json({message_code:'error_0795a0b4a0a6'},{status:400});}
 const db=await createClient(AbortSignal.timeout(8000)),{data:{user}}=await db.auth.getUser();if(!user)return NextResponse.json({message_code:'route_ac6a88b19530'},{status:401});
 try{return NextResponse.json(await getProfileGrid(db,user.id,cursor));}catch{return NextResponse.json({message_code:'error_0795a0b4a0a6'},{status:503});}
}
