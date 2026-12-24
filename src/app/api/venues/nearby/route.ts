import {createClient} from '@/lib/supabase/server';
import {lookupNearbyVenues} from '@/lib/venues/service';

const headers = {'Cache-Control': 'private, no-store'};

export async function GET(request: Request) {
  const db = await createClient();
  const {data: {user}} = await db.auth.getUser();
  if (!user || user.is_anonymous === true) return Response.json({message_code: 'route_ac6a88b19530'}, {status: 401, headers});
  const params = new URL(request.url).searchParams;
  const lat = Number(params.get('lat')), lng = Number(params.get('lng'));
  if (params.get('lat') === null || params.get('lng') === null || !Number.isFinite(lat) || !Number.isFinite(lng)) {
    return Response.json({message_code: 'route_dda2430fe244'}, {status: 400, headers});
  }
  const result = await lookupNearbyVenues({lat, lng});
  if (!result.ok) {
    if (result.reason === 'invalid_point') return Response.json({message_code: 'route_dda2430fe244'}, {status: 400, headers});
    return Response.json({message_code: 'route_0589cb0b61ce'}, {status: 503, headers});
  }
  return Response.json({venues: result.venues}, {headers});
}
