'use client';

import { publishWaitStats } from '@/lib/posts/wait-stats-client';

let inflight: Promise<void> | null = null;
let lastFetchAt = 0;
const minIntervalMs = 60_000;

/** Load wait stats once per tab while a waiting card is visible (#1597 A5). */
export function ensureWaitStatsLoaded(): void {
  if (typeof window === 'undefined') return;
  const now = Date.now();
  if (inflight || now - lastFetchAt < minIntervalMs) return;
  lastFetchAt = now;
  inflight = fetch('/api/me/wait-stats', {
    credentials: 'include',
    cache: 'no-store',
  })
    .then((response) => (response.ok ? response.json() : null))
    .then((payload) => {
      if (payload) publishWaitStats(payload);
    })
    .catch(() => undefined)
    .finally(() => {
      inflight = null;
    });
}