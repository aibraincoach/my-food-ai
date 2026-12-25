'use client';

import { abortSignals } from '@/lib/cancellation';
import { createClient } from '@/lib/supabase/client';
import { parseMealWaitStats, type MealWaitStats } from './wait-time';

export type ClientWaitStats = {
  photo: MealWaitStats | null;
  typed: MealWaitStats | null;
  hintsSeen: string[];
  mealCount: number;
};

const KEEP_MS = 10 * 60_000;
let cached: ClientWaitStats | null = null;
let askedAt = 0;
let lastAccount: string | null | undefined;
let authSubscription: { unsubscribe: () => void } | null = null;
const listeners = new Set<() => void>();

function clearWaitStatsCache() {
  cached = null;
  askedAt = 0;
  for (const listener of listeners) listener();
}

function ensureAuthCacheListener() {
  if (authSubscription) return;
  const {
    data: { subscription },
  } = createClient().auth.onAuthStateChange((_event, session) => {
    const next = session?.user?.id ?? null;
    if (lastAccount !== undefined && lastAccount !== next) clearWaitStatsCache();
    lastAccount = next;
  });
  authSubscription = subscription;
}

export const currentWaitStats = (): ClientWaitStats | null => cached;

async function load(): Promise<void> {
  askedAt = Date.now();
  try {
    const response = await fetch('/api/me/wait-stats', { cache: 'no-store', signal: abortSignals.timeout(10_000) });
    if (response.ok) publishWaitStats(await response.json());
    else askedAt = 0;
  } catch {
    // The card leaves out the time and the tip. The next waiting meal asks again.
    askedAt = 0;
  }
}
const posted = () => void load();

/** Only a waiting card subscribes, so nothing is asked while no meal waits (PM, Dec 25). All cards share one answer. */
export function subscribeWaitStats(listener: () => void): () => void {
  ensureAuthCacheListener();
  if (!listeners.size) window.addEventListener('post-created', posted);
  listeners.add(listener);
  if (Date.now() - askedAt > KEEP_MS) void load();
  return () => {
    listeners.delete(listener);
    if (!listeners.size) window.removeEventListener('post-created', posted);
  };
}

export function publishWaitStats(payload: unknown): void {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return;
  const value = payload as Record<string, unknown>;
  cached = {
    photo: parseMealWaitStats(value.photo),
    typed: parseMealWaitStats(value.typed),
    hintsSeen: Array.isArray(value.hintsSeen)
      ? value.hintsSeen.filter((entry): entry is string => typeof entry === 'string')
      : [],
    mealCount: typeof value.mealCount === 'number' && value.mealCount >= 0 ? value.mealCount : 0,
  };
  for (const listener of listeners) listener();
}

/** After a successful forever dismiss, every waiting card hides tips without waiting for refetch. */
export function markHintSeenLocally(key: string): void {
  if (!cached) {
    cached = { photo: null, typed: null, hintsSeen: [key], mealCount: 0 };
  } else if (!cached.hintsSeen.includes(key)) {
    cached = { ...cached, hintsSeen: [...cached.hintsSeen, key] };
  }
  for (const listener of listeners) listener();
}
