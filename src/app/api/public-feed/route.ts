import {mealStatisticsViewer,recordServedMeals} from '@/lib/social/meal-statistics';
import {createClient} from '@/lib/supabase/server';
import {abortSignals} from '@/lib/cancellation';
import {forPage,takesUnfinished} from '@/lib/social/shared-numbers';
import {readPublicFeed,parsePublicCursor} from '@/lib/social/public-feed';
const headers={'Cache-Control':'private, no-store'};
export async function GET(request:Request){
 const params=new URL(request.url).searchParams,before=params.get('before');
 if(before){try{parsePublicCursor(before);}catch{return Response.json({message_code:'unknownFailure'},{status:400,headers});}}
 try{
  const db=await createClient(abortSignals.timeout(8000));
  const viewer=mealStatisticsViewer(db);
  const read=await readPublicFeed(db,before),page={...read,cards:forPage(read.cards,takesUnfinished(params))};
  if(request.method==="GET"&&page.cards.length)recordServedMeals(page.cards.map(meal=>meal.id),viewer);
  return Response.json(page,{headers});
 }
 catch{return Response.json({message_code:'unknownFailure'},{status:503,headers});}
}
