import {readAgentText} from '@/lib/agents/request-body';
import {authRedirectOrigin} from '@/lib/auth/redirect-origin';
import {abortSignals} from '@/lib/cancellation';
import {isUuid} from '@/lib/posts/items';
import {createClient} from '@/lib/supabase/server';

type Context = {params: Promise<{id: string}>};
const headers = {'Cache-Control': 'private, no-store'};
const fail = (status: number, code = 'unknownFailure') => Response.json({code}, {status, headers});

function rpcFailure(code: string) {
  if (code === 'PT429') return fail(429, 'rate_limited');
  if (code === 'PT409') return fail(409, 'meal_comment_limit');
  if (code === '42501') return fail(404);
  return fail(code === '22023' ? 400 : 503);
}

export async function GET(request: Request, {params}: Context) {
  const {id} = await params;
  if (!isUuid(id)) return fail(404);

  const query = new URL(request.url).searchParams;
  const commentId = query.get('status');
  const db = await createClient(abortSignals.timeout(8000));

  if (commentId !== null) {
    if (!isUuid(commentId)) return fail(400);
    const {data, error} = await db.rpc('read_my_meal_comment_status', {
      p_post_id: id,
      p_comment_id: commentId,
    });
    if (error) return rpcFailure(error.code);
    if (!data) return fail(404);
    if (data === 'blocked') return fail(422, 'moderation_refused');
    return Response.json({status: data}, {headers});
  }

  const beforeAt = query.get('beforeAt');
  const beforeId = query.get('beforeId');
  if ((beforeAt === null) !== (beforeId === null) ||
      (beforeAt !== null && (!Number.isFinite(Date.parse(beforeAt)) || !isUuid(beforeId)))) {
    return fail(400);
  }

  const summary = query.get('summary') === '1';
  const [{data, error}, {data: auth}] = await Promise.all([
    db.rpc('read_meal_reactions', {
      p_post_id: id,
      p_before_at: beforeAt,
      p_before_id: beforeId,
      p_limit: summary ? 1 : 31,
    }),
    db.auth.getClaims(),
  ]);
  if (error) return rpcFailure(error.code);
  if (!data) return fail(404);
  const {comments, like_count, liked_by_me, comment_count, comment_full} = data;
  return Response.json({
    like_count, liked_by_me, comment_count,
    comment_full: comment_full === true,
    can_write: typeof auth?.claims.sub === 'string' && auth.claims.is_anonymous !== true,
    comments: summary ? [] : comments.slice(0, 30),
    has_more: !summary && comments.length > 30,
  }, {headers});
}

export async function POST(request: Request, {params}: Context) {
  const {id} = await params;
  if (!isUuid(id)) return fail(404);
  if (!authRedirectOrigin(request.headers.get('origin')) ||
      request.headers.get('sec-fetch-site') === 'cross-site') return fail(403);
  if (request.headers.get('content-type')?.split(';', 1)[0]?.trim() !== 'application/json') return fail(415);

  let action;
  try {
    const text = await readAgentText(request);
    if (Buffer.byteLength(text) > 4096) return fail(413);
    action = JSON.parse(text);
  }
  catch { return fail(400); }

  const db = await createClient(abortSignals.timeout(8000));
  const {data: {user}} = await db.auth.getUser();
  if (!user || user.is_anonymous) return fail(401);

  if (action?.kind === 'like' && typeof action.liked === 'boolean') {
    const {data, error} = await db.rpc('set_meal_like', {p_post_id: id, p_liked: action.liked});
    if (error) return rpcFailure(error.code);
    return Response.json({liked: data}, {headers});
  }

  if (action?.kind === 'comment' && typeof action.text === 'string') {
    const {data, error} = await db.rpc('add_meal_comment', {p_post_id: id, p_body: action.text});
    if (error) return rpcFailure(error.code);
    return Response.json({id: data, status: 'pending'}, {status: 202, headers});
  }

  if (action?.kind === 'delete' && isUuid(action.commentId)) {
    const {data, error} = await db.rpc('delete_meal_comment', {p_comment_id: action.commentId});
    if (error) return rpcFailure(error.code);
    return data ? Response.json({deleted: true}, {headers}) : fail(404);
  }

  return fail(400);
}
