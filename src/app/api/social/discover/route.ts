import {createClient} from '@/lib/supabase/server';
import {parseFeedCursor} from '@/lib/posts/feed-cursor';
import {readDiscoverCards} from '@/lib/social/discover-read';
const headers={'Cache-Control':'private, no-store'};
const fail=(status:number)=>Response.json({message_code:'unknownFailure'},{status,headers});
/** Next page of Home's continuation (Round 40), for the signed-in viewer only. */
export async function GET(request:Request){
 const before=new URL(request.url).searchParams.get('before');
 if(before){try{parseFeedCursor(before);}catch{return fail(400);}}
 const db=await createClient();
 const {data:{user}}=await db.auth.getUser();if(!user)return fail(401);
 try{return Response.json(await readDiscoverCards(db,before??undefined),{headers});}
 catch{return fail(503);}
}
