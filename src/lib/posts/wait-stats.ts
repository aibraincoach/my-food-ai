import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';

const KEEP_MS = 10 * 60_000;
let kept: { at: number; value: Promise<unknown> } | null = null;

/** The measured times are the same for everyone, so one answer serves every waiting meal for 10 minutes. */
export async function readWaitTimes(): Promise<unknown> {
  if (!kept || Date.now() - kept.at > KEEP_MS) {
    const asked = { at: Date.now(), value: ask() };
    kept = asked;
    asked.value.catch(() => {
      if (kept === asked) kept = null;
    });
  }
  return kept.value;
}

async function ask(): Promise<unknown> {
  const { data, error } = await createAdminClient().rpc('meal_wait_stats');
  if (error) throw new Error('The usual wait times could not be read.');
  return data;
}
