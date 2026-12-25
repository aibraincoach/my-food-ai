'use client';

import { createClient } from '@/lib/supabase/client';

export type HintKey = 'capture' | 'thread' | 'thumbs' | 'modes' | 'wait_tips';
const isHint = (key: string): key is HintKey =>
  ['capture', 'thread', 'thumbs', 'modes', 'wait_tips'].includes(key);

// Save the preference without a server action re-rendering the route being opened.
export async function dismissHint(key: HintKey): Promise<void> {
  if (!isHint(key)) throw new Error('Unknown hint.');
  const { error } = await createClient().rpc('dismiss_hint', { hint_key: key });
  if (error) throw new Error('Hint could not be saved.');
}
