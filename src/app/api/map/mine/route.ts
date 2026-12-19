import {createClient} from '@/lib/supabase/server';
import {abortSignals} from '@/lib/cancellation';
import {parseOwnMapResponse} from '@/lib/map/map';

const headers = {'Cache-Control': 'private, no-store'};
const fail = (status: number) => Response.json({message_code: 'unknownFailure'}, {status, headers});

/** Map 1: the signed-in owner's own map. Never available to another account,
 * a signed-out visitor, a share link or an agent token. */
export async function GET(request: Request) {
  try {
    const db = await createClient(abortSignals.any([request.signal, abortSignals.timeout(8000)]));
    const {data: {user}} = await db.auth.getUser();
    if (!user || user.is_anonymous === true) return fail(401);
    const {data, error} = await db.rpc('map_my_places');
    if (error) return fail(503);
    const parsed = parseOwnMapResponse(data);
    if (!parsed) return fail(503);
    return Response.json(parsed, {headers});
  } catch {
    return fail(503);
  }
}
