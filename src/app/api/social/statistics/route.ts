import {engagementClient,engagementError,engagementHeaders} from '@/lib/social/engagement-route';
import {readMealStatistics} from '@/lib/social/meal-statistics';
import {isUuid} from '@/lib/posts/items';

export async function GET(request: Request) {
 const params=new URL(request.url).searchParams;
 const postId=params.get('post');
 const period=params.get('period')??'week';
 if((postId!==null&&!isUuid(postId))||(period!=='week'&&period!=='all'))return engagementError(400);
 try{
  const db=await engagementClient(request);
  if(db instanceof Response)return db;
  const stats=await readMealStatistics(db,postId,period==='week');
  return stats?Response.json(stats,{headers:engagementHeaders}):engagementError(404);
 }catch{return engagementError(503);}
}
