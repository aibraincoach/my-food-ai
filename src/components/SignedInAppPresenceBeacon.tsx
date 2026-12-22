import {createClient} from '@/lib/supabase/server';
import AppPresenceBeacon from '@/components/AppPresenceBeacon';

/** One app-wide presence heartbeat for joined signed-in users (Round 106 §8). */
export default async function SignedInAppPresenceBeacon() {
  const db = await createClient();
  const {data: {user}} = await db.auth.getUser();
  if (!user || user.is_anonymous) return null;
  return <AppPresenceBeacon />;
}