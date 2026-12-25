import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';

export async function GET() {
  const client = await createClient();
  const {
    data: { user },
  } = await client.auth.getUser();
  if (!user) return new Response(null, { status: 401 });

  const [photoResult, typedResult, profileResult, mealCountResult] = await Promise.all([
    client.rpc('meal_wait_stats', { p_kind: 'photo' }),
    client.rpc('meal_wait_stats', { p_kind: 'typed' }),
    client.from('profiles').select('hints_seen').eq('id', user.id).maybeSingle(),
    client
      .from('posts')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', user.id)
      .is('deleted_at', null),
  ]);

  if (photoResult.error || typedResult.error || profileResult.error || mealCountResult.error) {
    return new Response(null, { status: 500 });
  }

  return NextResponse.json(
    {
      photo: photoResult.data,
      typed: typedResult.data,
      hintsSeen: profileResult.data?.hints_seen ?? [],
      mealCount: mealCountResult.count ?? 0,
    },
    { headers: { 'Cache-Control': 'private, no-store' } },
  );
}