import {recordServedMeals} from '@/lib/social/meal-statistics';
import {socialHandle} from '@/lib/social/visibility';
import {createClient} from '@/lib/supabase/server';
import {encodeFeedCursor,parseFeedCursor} from '@/lib/posts/feed-cursor';
import {readProfileCards,readSocialCards} from '@/lib/social/read';
const headers={'Cache-Control':'private, no-store'};
const fail=(status:number)=>Response.json({message_code:'unknownFailure'},{status,headers});
export async function GET(request:Request){
 const db=await createClient();
 const params=new URL(request.url).searchParams,before=params.get('before'),rawAuthor=params.get('author'),author=rawAuthor===null?null:socialHandle(rawAuthor);
 if(rawAuthor!==null&&!author)return fail(400);
 let viewerId:string|undefined;
 if(!author){const {data:{user}}=await db.auth.getUser();if(!user)return fail(401);viewerId=user.id;}
 if(before){try{parseFeedCursor(before);}catch{return fail(400);}}
 try{
  const rows=(author?await readProfileCards(db,author,before??undefined):await readSocialCards(db,{before:before??undefined,limit:21})),cards=rows.slice(0,20);
  const last=cards.at(-1);
  if(request.method==='GET'&&!author)recordServedMeals(cards.map(meal=>meal.id),viewerId);
  return Response.json({cards,next:rows.length>20&&last?encodeFeedCursor({id:last.id,eaten_at:last.eaten_at}):null},{headers});
 }catch{return fail(503);}
}
