import {recordServedMeals} from '@/lib/social/meal-statistics';
import {socialHandle} from '@/lib/social/visibility';
import {createClient} from '@/lib/supabase/server';
import {parseFeedCursor} from '@/lib/posts/feed-cursor';
import {forPage,takesUnfinished} from '@/lib/social/shared-numbers';
import {readProfileCardPage,readSocialCardPage} from '@/lib/social/read';
const headers={'Cache-Control':'private, no-store'};
const fail=(status:number)=>Response.json({message_code:'unknownFailure'},{status,headers});
export async function GET(request:Request){
 const db=await createClient();
 const params=new URL(request.url).searchParams,before=params.get('before'),rawAuthor=params.get('author'),author=rawAuthor===null?null:socialHandle(rawAuthor);
 if(rawAuthor!==null&&!author)return fail(400);
 const {data:{user}}=await db.auth.getUser(),viewerId=user?.id;
 if(!author&&!user)return fail(401);
 if(before){try{parseFeedCursor(before);}catch{return fail(400);}}
 try{
  const page=author?await readProfileCardPage(db,author,before??undefined,!user||user.is_anonymous===true):await readSocialCardPage(db,{before:before??undefined}),cards=forPage(page.cards,takesUnfinished(params));
  if(request.method==='GET'&&!author)recordServedMeals(cards.map(meal=>meal.id),viewerId);
  return Response.json({cards,next:page.next},{headers});
 }catch{return fail(503);}
}
