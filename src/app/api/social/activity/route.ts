import {engagementClient, engagementError, engagementHeaders, engagementRpcError} from '@/lib/social/engagement-route';

export async function GET(request: Request) {
  const db = await engagementClient(request);
  if (db instanceof Response) return db;
  const {data, error} = await db.rpc('read_meal_activity');
  if (error) return engagementRpcError(error.code);
  if (!Array.isArray(data)) return engagementError(503);
  return Response.json({activity: data}, {headers: engagementHeaders});
}
