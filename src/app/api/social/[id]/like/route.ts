import {engagementClient, engagementError, engagementHeaders, engagementRpcError} from '@/lib/social/engagement-route';
import {isUuid} from '@/lib/posts/items';

type Context = {params: Promise<{id: string}>};

async function setLike(request: Request, context: Context, liked: boolean) {
  const db = await engagementClient(request);
  if (db instanceof Response) return db;
  const {id} = await context.params;
  if (!isUuid(id)) return engagementError(404);
  const {data, error} = await db.rpc('set_meal_like', {p_post_id: id, p_liked: liked});
  if (error) return engagementRpcError(error.code);
  if (typeof data !== 'boolean') return engagementError(503);
  return Response.json({liked: data}, {headers: engagementHeaders});
}

export const PUT = (request: Request, context: Context) => setLike(request, context, true);
export const DELETE = (request: Request, context: Context) => setLike(request, context, false);
