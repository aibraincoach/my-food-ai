import {createClient} from '@/lib/supabase/server';
import {isUuid} from '@/lib/posts/items';
import {authRedirectOrigin} from '@/lib/auth/redirect-origin';

const headers = {'Cache-Control': 'private, no-store'};
const fail = (status: number) => Response.json({message_code: 'unknownFailure'}, {status, headers});

/** Owner-only read and write of a meal's "Show on the map" switch. */
export async function GET(_request: Request, {params}: {params: Promise<{id: string}>}) {
  const db = await createClient();
  const {data: {user}} = await db.auth.getUser();
  if (!user || user.is_anonymous === true) return fail(401);
  const {id} = await params;
  if (!isUuid(id)) return fail(404);
  const post = await db.from('posts').select('id,show_on_map,visibility,status').eq('id', id).eq('user_id', user.id).is('deleted_at', null).maybeSingle();
  if (post.error) return fail(503);
  if (!post.data) return fail(404);
  const location = await db.from('post_locations').select('post_id').eq('post_id', id).maybeSingle();
  if (location.error) return fail(503);
  return Response.json({id, show_on_map: post.data.show_on_map, has_location: Boolean(location.data)}, {headers});
}

export async function PATCH(request: Request, {params}: {params: Promise<{id: string}>}) {
  const db = await createClientFor(request);
  if (db instanceof Response) return db;
  const {id} = await params;
  if (!isUuid(id)) return fail(404);
  const body = await request.json().catch(() => null);
  if (typeof body?.show_on_map !== 'boolean') return fail(400);
  const {data, error} = await db.rpc('set_post_show_on_map', {p_post_id: id, p_show_on_map: body.show_on_map});
  if (error) return fail(error.code === '42501' ? 404 : error.code === '22023' ? 400 : 503);
  if (typeof data !== 'boolean') return fail(503);
  return Response.json({id, show_on_map: data}, {headers});
}

async function createClientFor(request: Request) {
  const origin = request.headers.get('origin');
  if (request.headers.get('sec-fetch-site') === 'cross-site' || (origin && !authRedirectOrigin(origin))) return fail(403);
  const db = await createClient();
  const {data: {user}} = await db.auth.getUser();
  if (!user || user.is_anonymous === true) return fail(401);
  return db;
}
