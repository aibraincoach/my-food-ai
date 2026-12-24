import {createClient} from '@/lib/supabase/server';
import {lookupVenuesByName} from '@/lib/venues/service';
import {venueLookupAllowed} from '@/lib/venues/rate-limit';

const headers = {'Cache-Control': 'private, no-store'};

export async function GET(request: Request) {
  const db = await createClient();
  const {data: {user}} = await db.auth.getUser();
  if (!user || user.is_anonymous === true) return Response.json({message_code: 'route_ac6a88b19530'}, {status: 401, headers});
  if (!venueLookupAllowed(user.id)) return Response.json({message_code: 'route_b7e3c4a91d22'}, {status: 429, headers});
  const params = new URL(request.url).searchParams;
  const lat = Number(params.get('lat')), lng = Number(params.get('lng'));
  const query = (params.get('q') ?? '').trim();
  if (params.get('lat') === null || params.get('lng') === null || !Number.isFinite(lat) || !Number.isFinite(lng) || !query || query.length > 100) {
    return Response.json({message_code: 'route_dda2430fe244'}, {status: 400, headers});
  }
  const result = await lookupVenuesByName({lat, lng}, query);
  if (!result.ok) {
    if (result.reason === 'invalid_point' || result.reason === 'invalid_query') return Response.json({message_code: 'route_dda2430fe244'}, {status: 400, headers});
    return Response.json({message_code: 'route_0589cb0b61ce'}, {status: 503, headers});
  }
  return Response.json({venues: result.venues}, {headers});
}
