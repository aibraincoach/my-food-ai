import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';

const cacheTtlMs = 10 * 60 * 1000;
let cached:
  | {
      at: number;
      photo: unknown;
      typed: unknown;
    }
  | null = null;

export async function GET() {
  const client = await createClient();
  const {
    data: { user },
  } = await client.auth.getUser();
  if (!user) return new Response(null, { status: 401 });

  const now = Date.now();
  let photo: unknown;
  let typed: unknown;
  if (cached && now - cached.at < cacheTtlMs) {
    ({ photo, typed } = cached);
  } else {
    const statsResult = await client.rpc('meal_wait_stats');
    if (statsResult.error || !statsResult.data || typeof statsResult.data !== 'object') {
      return new Response(null, { status: 500 });
    }
    const bucket = statsResult.data as { photo?: unknown; typed?: unknown };
    photo = bucket.photo ?? null;
    typed = bucket.typed ?? null;
    cached = { at: now, photo, typed };
  }

  const [profileResult, mealCountResult] = await Promise.all([
    client.from('profiles').select('hints_seen').eq('id', user.id).maybeSingle(),
    client
      .from('posts')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', user.id)
      .is('deleted_at', null),
  ]);

  if (profileResult.error || mealCountResult.error) {
    return new Response(null, { status: 500 });
  }

  return NextResponse.json(
    {
      photo,
      typed,
      hintsSeen: profileResult.data?.hints_seen ?? [],
      mealCount: mealCountResult.count ?? 0,
    },
    { headers: { 'Cache-Control': 'private, max-age=600' } },
  );
}