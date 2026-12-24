// #1592: best-effort per-instance per-user limit for venue lookups (each call reads up to nine R2 tiles).
// It is not a shared store across serverless instances; R2 tile caching is the main cost control.
const WINDOW_MS = 60_000;
const LIMIT = 60;
const hits = new Map<string, number[]>();
export function venueLookupAllowed(userId: string, now = Date.now()): boolean {
  const recent = (hits.get(userId) ?? []).filter(at => at > now - WINDOW_MS);
  hits.delete(userId);
  if (recent.length >= LIMIT) { hits.set(userId, recent); return false; }
  recent.push(now);
  hits.set(userId, recent);
  if (hits.size > 5000) { const first = hits.keys().next().value; if (first !== undefined) hits.delete(first); }
  return true;
}
