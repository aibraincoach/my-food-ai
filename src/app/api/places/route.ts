import {createClient} from '@/lib/supabase/server';

const headers = {'Cache-Control': 'private, no-store'};
const fail = (status: number) => Response.json({message_code: 'unknownFailure'}, {status, headers});

/** Owner's saved places for Choose a place (Round 56). */
export async function GET() {
  const db = await createClient();
  const {data: {user}} = await db.auth.getUser();
  if (!user || user.is_anonymous === true) return fail(401);
  const {data, error} = await db.rpc('my_places');
  if (error) return fail(503);
  const places = (data ?? []).map((row: {id: string; name: string; meal_count: number}) => ({
    id: row.id, name: row.name, meal_count: row.meal_count,
  }));
  return Response.json({places}, {headers});
}