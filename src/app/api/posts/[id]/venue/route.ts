import {createClient} from '@/lib/supabase/server';
import {createAdminClient} from '@/lib/supabase/admin';
import {isUuid} from '@/lib/posts/items';
import {authRedirectOrigin} from '@/lib/auth/redirect-origin';
import {upsertPickedVenue} from '@/lib/venues/attach';
import {mealVenueFromRow, validVenueInput} from '@/lib/venues/validation';
import {venueLookupAllowed} from '@/lib/venues/rate-limit';

const headers = {'Cache-Control': 'private, no-store'};
const fail = (code: string, status: number) => Response.json({message_code: code}, {status, headers});

export async function GET(_request: Request, {params}: {params: Promise<{id: string}>}) {
  const db = await createClient();
  const {data: {user}} = await db.auth.getUser();
  if (!user || user.is_anonymous === true) return fail('route_ac6a88b19530', 401);
  const {id} = await params;
  if (!isUuid(id)) return fail('route_dda2430fe244', 404);
  const {data, error} = await db.rpc('meal_venue', {p_post: id});
  if (error) return fail('route_df9da5472d5f', error.code === '42501' ? 404 : 503);
  const row = Array.isArray(data) ? data[0] : data;
  if (!row) return fail('route_dda2430fe244', 404);
  return Response.json(mealVenueFromRow(row as Record<string, unknown>), {headers});
}

export async function POST(request: Request, {params}: {params: Promise<{id: string}>}) {
  const origin = request.headers.get('origin');
  if (request.headers.get('sec-fetch-site') === 'cross-site' || (origin && !authRedirectOrigin(origin))) return fail('route_dda2430fe244', 403);
  const db = await createClient();
  const {data: {user}} = await db.auth.getUser();
  if (!user || user.is_anonymous === true) return fail('route_ac6a88b19530', 401);
  const {id} = await params;
  if (!isUuid(id)) return fail('route_dda2430fe244', 404);
  const body = await request.json().catch(() => null);
  const action = body?.action;
  const admin = createAdminClient();
  if (action === 'unlink') {
    const {error} = await db.rpc('unlink_meal_venue', {p_post: id});
    if (error) return fail('route_df9da5472d5f', error.code === 'P0002' ? 404 : 503);
    return Response.json({ok: true}, {headers});
  }
  if (action === 'move' || action === 'area') {
    if (!venueLookupAllowed(user.id)) return fail('route_b7e3c4a91d22', 429);
    if (!validVenueInput(body?.venue)) return fail('route_dda2430fe244', 400);
    const area = body?.area;
    if (action === 'area' && (typeof area !== 'string' || !area || area.length > 64)) return fail('route_dda2430fe244', 400);
    const fromLat = body?.from_lat, fromLng = body?.from_lng;
    const hasFrom = fromLat !== undefined || fromLng !== undefined;
    if (action === 'move' && hasFrom && (typeof fromLat !== 'number' || typeof fromLng !== 'number' || !Number.isFinite(fromLat) || !Number.isFinite(fromLng) || Math.abs(fromLat) > 90 || Math.abs(fromLng) > 180)) {
      return fail('route_dda2430fe244', 400);
    }
    // Check the meal belongs to this person before reading Overture data or writing a venue.
    const {data: ownedRow, error: ownedError} = await db.rpc('meal_venue', {p_post: id});
    if (ownedError) return fail('route_df9da5472d5f', ownedError.code === '42501' ? 404 : 503);
    if (!ownedRow || (Array.isArray(ownedRow) && ownedRow.length === 0)) return fail('route_dda2430fe244', 404);
    const venueResult = await upsertPickedVenue(admin, body.venue);
    if (venueResult === 'not_found') return fail('route_dda2430fe244', 400);
    if (venueResult === 'unavailable') return fail('route_df9da5472d5f', 503);
    if (action === 'area') {
      const {data, error} = await db.rpc('move_area_meals_to_venue', {p_area: area, p_venue: body.venue.id, p_anchor: id});
      if (error) return fail('route_df9da5472d5f', error.code === 'P0002' || error.code === '42501' ? 404 : error.code === '22023' ? 400 : 503);
      return Response.json({ok: true, moved: typeof data === 'number' ? data : 0}, {headers});
    }
    const {error} = await db.rpc('move_meal_to_venue', {
      p_post: id, p_venue: body.venue.id,
      ...(hasFrom ? {p_from_lat: fromLat, p_from_lng: fromLng} : {}),
    });
    if (error) return fail('route_df9da5472d5f', error.code === 'P0002' || error.code === '42501' ? 404 : error.code === '22023' ? 400 : 503);
    return Response.json({ok: true}, {headers});
  }
  return fail('route_dda2430fe244', 400);
}
