import {createClient} from '@/lib/supabase/server';
import {isUuid} from '@/lib/posts/items';
import {authRedirectOrigin} from '@/lib/auth/redirect-origin';
import {placeNameTooLong, trimPlaceName} from '@/lib/places/types';

const headers = {'Cache-Control': 'private, no-store'};
const fail = (status: number) => Response.json({message_code: 'unknownFailure'}, {status, headers});

export async function POST(request: Request, {params}: {params: Promise<{id: string}>}) {
  const origin = request.headers.get('origin');
  if (request.headers.get('sec-fetch-site') === 'cross-site' || (origin && !authRedirectOrigin(origin))) return fail(403);
  const db = await createClient();
  const {data: {user}} = await db.auth.getUser();
  if (!user || user.is_anonymous === true) return fail(401);
  const {id} = await params;
  if (!isUuid(id)) return fail(404);
  const body = await request.json().catch(() => null);
  if (body?.action !== 'rename') return fail(400);
  const name = typeof body?.name === 'string' ? trimPlaceName(body.name) : '';
  if (!name || placeNameTooLong(name)) return fail(400);
  const {error} = await db.rpc('rename_place', {p_place: id, p_name: name});
  if (error) return fail(error.code === 'P0002' ? 404 : error.code === '23514' || error.code === 'check_violation' ? 400 : 503);
  return Response.json({ok: true}, {headers});
}