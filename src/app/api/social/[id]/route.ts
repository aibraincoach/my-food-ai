import {createClient} from '@/lib/supabase/server';
import {isUuid} from '@/lib/posts/items';
import {forPage,takesUnfinished} from '@/lib/social/shared-numbers';
import {readSocialCards} from '@/lib/social/read';
const headers={'Cache-Control':'private, no-store'};
const fail=(status:number)=>Response.json({message_code:'unknownFailure'},{status,headers});
export async function GET(request:Request,{params}:{params:Promise<{id:string}>}){
 const db=await createClient(),{data:{user}}=await db.auth.getUser();if(!user)return fail(401);
 const {id}=await params;if(!isUuid(id))return fail(404);
 try{
  const [card]=forPage(await readSocialCards(db,{postId:id,limit:1}),takesUnfinished(new URL(request.url).searchParams));if(!card)return fail(404);
  return Response.json({card},{headers});
 }catch{return fail(503);}
}
