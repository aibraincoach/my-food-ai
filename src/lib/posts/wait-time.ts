// #1597: measured wait copy from SQL meal_wait_stats (7-day median / p90).
export type MealWaitKind = 'photo' | 'typed';

export type MealWaitStats = {
  kind: MealWaitKind;
  count: number;
  medianMs: number;
  p90Ms: number;
};

export type MealWaitCopy =
  | { show: false }
  | { show: true; typicalMinutes: number; withinMinutes: number };

const MIN_SAMPLES = 20;

export function parseMealWaitStats(value: unknown): MealWaitStats | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  if (v.kind !== 'photo' && v.kind !== 'typed') return null;
  if (typeof v.count !== 'number' || !Number.isInteger(v.count) || v.count < 0) return null;
  if (typeof v.medianMs !== 'number' || !Number.isFinite(v.medianMs) || v.medianMs < 0) return null;
  if (typeof v.p90Ms !== 'number' || !Number.isFinite(v.p90Ms) || v.p90Ms < v.medianMs) return null;
  return { kind: v.kind, count: v.count, medianMs: v.medianMs, p90Ms: v.p90Ms };
}

/** Whole minutes for ICU, rounding up so the line never understates. */
export function minutesFromMs(ms: number): number {
  return Math.max(1, Math.ceil(ms / 60_000));
}

export function mealWaitCopy(stats: MealWaitStats | null): MealWaitCopy {
  if (!stats || stats.count < MIN_SAMPLES) return { show: false };
  return {
    show: true,
    typicalMinutes: minutesFromMs(stats.medianMs),
    withinMinutes: minutesFromMs(stats.p90Ms),
  };
}