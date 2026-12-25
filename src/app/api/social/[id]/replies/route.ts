import {engagementClient, engagementError, engagementHeaders, engagementRpcError} from '@/lib/social/engagement-route';
import {encodeReplyCursor, parseReplyBody, parseReplyCursor} from '@/lib/social/engagement';
import {isUuid} from '@/lib/posts/items';

type Context = {params: Promise<{id: string}>};
const pageSize = 30;

export async function GET(request: Request, {params}: Context) {
  const db = await engagementClient(request);
  if (db instanceof Response) return db;
  const {id} = await params;
  if (!isUuid(id)) return engagementError(404);
  const after = new URL(request.url).searchParams.get('after');
  let cursor;
  try { cursor = after ? parseReplyCursor(after) : null; }
  catch { return engagementError(400); }

  const {data, error} = await db.rpc('read_meal_replies', {
    p_post_id: id, p_after_at: cursor?.created_at ?? null, p_after_id: cursor?.id ?? null, p_limit: pageSize + 1,
  });
  if (error) return engagementRpcError(error.code);
  if (!Array.isArray(data) || data.length > pageSize + 1) return engagementError(503);
  const replies = data.slice(0, pageSize);
  const last = replies.at(-1);
  return Response.json({
    replies,
    next: last && data.length > pageSize ? encodeReplyCursor(last) : null,
  }, {headers: engagementHeaders});
}

export async function POST(request: Request, {params}: Context) {
  const input: unknown = await request.json().catch(() => null);
  const db = await engagementClient(request, (input as {owner_id?: unknown} | null)?.owner_id);
  if (db instanceof Response) return db;
  const {id} = await params;
  if (!isUuid(id)) return engagementError(404);
  const parsed = parseReplyBody(input);
  if (parsed === null) return engagementError(400);
  const {data, error} = await db.rpc('add_meal_reply', {
    p_post_id: id, p_body: parsed.body, p_media_id: parsed.mediaId,
  });
  if (error) return engagementRpcError(error.code);
  if (!isUuid(data)) return engagementError(503);
  return Response.json({id: data}, {status: 201, headers: engagementHeaders});
}
