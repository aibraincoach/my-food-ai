import { NextResponse } from 'next/server';
import { readWaitTimes } from '@/lib/posts/wait-stats';
import { createClient } from '@/lib/supabase/server';

export async function GET() {
  const client = await createClient();
  const {
    data: { user },
  } = await client.auth.getUser();
  if (!user) return new Response(null, { status: 401 });

  const [times, profile, meals] = await Promise.all([
    readWaitTimes().catch(() => null),
    client.from('profiles').select('hints_seen').eq('id', user.id).maybeSingle(),
    client.from('posts').select('id', { count: 'exact', head: true }).eq('user_id', user.id).is('deleted_at', null),
  ]);
  if (!times || profile.error || meals.error) return new Response(null, { status: 500 });

  return NextResponse.json(
    { ...(times as object), hintsSeen: profile.data?.hints_seen ?? [], mealCount: meals.count ?? 0 },
    { headers: { 'Cache-Control': 'private, no-store' } },
  );
}
