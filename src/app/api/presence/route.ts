import {createClient} from '@/lib/supabase/server';
import {NextResponse} from 'next/server';

export async function POST() {
  const db = await createClient();
  const {data: {user}} = await db.auth.getUser();
  if (!user || user.is_anonymous === true) return NextResponse.json({ok: false}, {status: 401});
  const {data, error} = await db.rpc('touch_app_presence');
  if (error) return NextResponse.json({ok: false}, {status: 500});
  return NextResponse.json({ok: true, at: data});
}