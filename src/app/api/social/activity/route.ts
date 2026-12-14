import {engagementClient, engagementError, engagementHeaders} from '@/lib/social/engagement-route';
import {readMealActivity} from '@/lib/social/activity';

export async function GET(request: Request) {
  const db = await engagementClient(request);
  if (db instanceof Response) return db;
  try { return Response.json({activity: await readMealActivity(db)}, {headers: engagementHeaders}); }
  catch { return engagementError(503); }
}
