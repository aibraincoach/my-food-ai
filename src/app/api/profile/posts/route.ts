import {abortSignals} from '@/lib/cancellation';
import {NextResponse} from 'next/server';
import {createClient} from '@/lib/supabase/server';
import {isUuid} from '@/lib/posts/items';
import {getProfileGrid,getProfileGridPost} from '@/lib/posts/grid';
import {parseCollectionCursor,type CollectionCursor} from '@/lib/posts/collection-cursor';
export async function GET(request:Request){
 const params=new URL(request.url).searchParams;const id=params.get('post_id');let cursor:CollectionCursor|undefined;
 try{if(params.getAll('cursor').length>1||params.has('q')||[...params.keys()].some(key=>!['cursor','post_id'].includes(key))||id!==null&&(!isUuid(id)||params.has('cursor')||params.getAll('post_id').length!==1))throw Error();if(params.has('cursor'))cursor=parseCollectionCursor(params.get('cursor')!);}catch{return NextResponse.json({message_code:'error_0795a0b4a0a6'},{status:400});}
 const db=await createClient(abortSignals.timeout(8000)),{data:{user}}=await db.auth.getUser();if(!user)return NextResponse.json({message_code:'route_ac6a88b19530'},{status:401});
 try{return NextResponse.json(id?{post:await getProfileGridPost(db,user.id,id)}:await getProfileGrid(db,user.id,cursor));}catch{return NextResponse.json({message_code:'error_0795a0b4a0a6'},{status:503});}
}
