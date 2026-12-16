import {mealStatisticsViewer,recordServedMeals} from '@/lib/social/meal-statistics';
import {createClient} from '@/lib/supabase/server';
import {abortSignals} from '@/lib/cancellation';
import {readPublicFeed,parsePublicCursor} from '@/lib/social/public-feed';
const headers={'Cache-Control':'private, no-store'};
export async function GET(request:Request){
 const before=new URL(request.url).searchParams.get('before');
 if(before){try{parsePublicCursor(before);}catch{return Response.json({message_code:'unknownFailure'},{status:400,headers});}}
 try{
  const db=await createClient(abortSignals.timeout(8000));
  const viewer=mealStatisticsViewer(db);
  const page=await readPublicFeed(db,before);
  if(request.method==="GET"&&page.cards.length)recordServedMeals(page.cards.map(meal=>meal.id),await viewer);
  return Response.json(page,{headers});
 }
 catch{return Response.json({message_code:'unknownFailure'},{status:503,headers});}
}
