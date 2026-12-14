import {engagementClient, engagementError, engagementHeaders, engagementRpcError} from '@/lib/social/engagement-route';
import {isUuid} from '@/lib/posts/items';

export async function DELETE(request: Request, {params}: {params: Promise<{id: string; replyId: string}>}) {
  const db = await engagementClient(request);
  if (db instanceof Response) return db;
  const {id, replyId} = await params;
  if (!isUuid(id) || !isUuid(replyId)) return engagementError(404);
  const {data, error} = await db.rpc('delete_meal_reply', {p_post_id: id, p_reply_id: replyId});
  if (error) return engagementRpcError(error.code);
  return data === true ? new Response(null, {status: 204, headers: engagementHeaders}) : engagementError(404);
}
