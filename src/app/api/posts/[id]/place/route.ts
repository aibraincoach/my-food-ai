import {createClient} from '@/lib/supabase/server';
import {isUuid} from '@/lib/posts/items';
import {authRedirectOrigin} from '@/lib/auth/redirect-origin';
import {placeNameTooLong, trimPlaceName} from '@/lib/places/types';

const headers = {'Cache-Control': 'private, no-store'};
const fail = (status: number) => Response.json({message_code: 'unknownFailure'}, {status, headers});

export async function GET(_request: Request, {params}: {params: Promise<{id: string}>}) {
  const db = await createClient();
  const {data: {user}} = await db.auth.getUser();
  if (!user || user.is_anonymous === true) return fail(401);
  const {id} = await params;
  if (!isUuid(id)) return fail(404);
  const {data, error} = await db.rpc('meal_place', {p_post: id});
  if (error) return fail(error.code === '42501' ? 404 : 503);
  const row = Array.isArray(data) ? data[0] : data;
  if (!row) return fail(404);
  return Response.json({
    place_id: row.place_id ?? null,
    name: row.name ?? null,
    meal_count: row.meal_count ?? null,
    has_location: Boolean(row.has_location),
  }, {headers});
}

export async function POST(request: Request, {params}: {params: Promise<{id: string}>}) {
  const db = await createClientFor(request);
  if (db instanceof Response) return db;
  const {id} = await params;
  if (!isUuid(id)) return fail(404);
  const body = await request.json().catch(() => null);
  const action = body?.action;
  if (action === 'move') {
    const placeId = body?.placeId;
    if (typeof placeId !== 'string' || !isUuid(placeId)) return fail(400);
    const {error} = await db.rpc('move_meal_to_place', {p_post: id, p_place: placeId});
    if (error) return fail(error.code === 'P0002' ? 404 : 503);
    return Response.json({ok: true}, {headers});
  }
  if (action === 'unlink') {
    const {error} = await db.rpc('unlink_meal_place', {p_post: id});
    if (error) return fail(error.code === 'P0002' ? 404 : 503);
    return Response.json({ok: true}, {headers});
  }
  if (action === 'save') {
    const name = typeof body?.name === 'string' ? trimPlaceName(body.name) : '';
    if (!name || placeNameTooLong(name)) return fail(400);
    const lat = body?.lat;
    const lng = body?.lng;
    const latProvided = lat !== undefined;
    const lngProvided = lng !== undefined;
    if (latProvided !== lngProvided) return fail(400);
    const useCoords = latProvided && lngProvided;
    if (useCoords) {
      if (typeof lat !== 'number' || typeof lng !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lng)) return fail(400);
      if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return fail(400);
      if (body?.accuracy_m !== undefined
        && (typeof body.accuracy_m !== 'number' || !Number.isFinite(body.accuracy_m) || body.accuracy_m < 0)) return fail(400);
    }
    const {data, error} = await db.rpc('save_meal_place', {
      p_post: id,
      p_name: name,
      ...(useCoords ? {p_lat: lat, p_lng: lng} : {}),
      ...(useCoords && body?.accuracy_m !== undefined ? {p_accuracy_m: body.accuracy_m} : {}),
    });
    if (error) return fail(error.code === '22023' || error.code === '23514' ? 400 : error.code === 'P0002' ? 404 : 503);
    return Response.json({ok: true, placeId: data}, {headers});
  }
  return fail(400);
}

async function createClientFor(request: Request) {
  const origin = request.headers.get('origin');
  if (request.headers.get('sec-fetch-site') === 'cross-site' || (origin && !authRedirectOrigin(origin))) return fail(403);
  const db = await createClient();
  const {data: {user}} = await db.auth.getUser();
  if (!user || user.is_anonymous === true) return fail(401);
  return db;
}