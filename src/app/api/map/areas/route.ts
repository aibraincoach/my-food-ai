import {createClient} from '@/lib/supabase/server';
import {abortSignals} from '@/lib/cancellation';
import {distinctPeople, MAP_MIN_PEOPLE_PER_AREA, parseAreaRows, parseBounds, type AreaMeal, type AreaMapData} from '@/lib/map/map';
import {forPage, numbersOf, takesUnfinished} from '@/lib/social/shared-numbers';
import {readPublicMeals} from '@/lib/social/public-read';

const headers = {'Cache-Control': 'private, no-store'};
const fail = (status: number) => Response.json({message_code: 'unknownFailure'}, {status, headers});

/** Map 2: public meals grouped into about 500 m areas. Anyone who can see
 * public meals can read it. Meal coordinates never leave the server. */
export async function GET(request: Request) {
  try {
    const bounds = parseBounds(new URL(request.url).searchParams.get('bbox'));
    if (!bounds) return fail(400);
    const signal = abortSignals.any([request.signal, abortSignals.timeout(8000)]);
    const db = await createClient(signal);
    const {data: {user}} = await db.auth.getUser();
    const {data, error} = await db.rpc('map_public_areas', {
      p_min_lat: bounds.minLat, p_min_lng: bounds.minLng,
      p_max_lat: bounds.maxLat, p_max_lng: bounds.maxLng,
    });
    if (error) return fail(503);
    const rows = parseAreaRows(data);
    if (!rows) return fail(503);

    const ids = [...new Set(rows.flatMap(row => row.meal_ids))].slice(0, 400);
    const cards = [];
    for (let index = 0; index < ids.length; index += 20) {
      cards.push(...await readPublicMeals(db, ids.slice(index, index + 20)));
    }
    const byId = new Map(forPage(cards, takesUnfinished(new URL(request.url).searchParams)).map(card => [card.id, card]));
    const areas: AreaMapData['areas'] = [];
    for (const row of rows) {
      const meals: AreaMeal[] = row.meal_ids.flatMap(id => {
        const card = byId.get(id);
        if (!card || card.visibility !== 'everyone') return [];
        return [{
          id: card.id, handle: card.handle, avatar_url: card.avatar_url,
          eaten_at: card.eaten_at, caption: card.caption, photos: card.photos, items: card.items, numbers: numbersOf(card),
        }];
      });
      if (!meals.length || distinctPeople(meals) < MAP_MIN_PEOPLE_PER_AREA) continue;
      areas.push({id: row.area_id, lat: row.center_lat, lng: row.center_lng, count: meals.length, meals});
    }

    let viewerHasLocation = false;
    if (user && user.is_anonymous !== true) {
      const owned = await db.from('post_locations').select('post_id, posts!inner(user_id, deleted_at, status)')
        .eq('posts.user_id', user.id).eq('posts.status', 'ready').is('posts.deleted_at', null).limit(1);
      viewerHasLocation = !owned.error && Array.isArray(owned.data) && owned.data.length > 0;
    }
    return Response.json({areas, viewerHasLocation}, {headers});
  } catch {
    return fail(503);
  }
}
