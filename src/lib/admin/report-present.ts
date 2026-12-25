import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { consoleCopy as copy } from '@/lib/admin/console-copy';

const messages = JSON.parse(
  readFileSync(new URL('../../../messages/en.json', import.meta.url), 'utf8'),
) as { postMenu: Record<string, string> };
import { parseMealWaitStats, type MealWaitStats } from '@/lib/posts/wait-time';
import type { AdminFeedbackTotalRow } from '@/lib/admin/content';

export function downReasonLabel(reason: string): string {
  const key = `estimateReason_${reason}` as keyof typeof messages.postMenu;
  return typeof messages.postMenu[key] === 'string' ? messages.postMenu[key] : copy.reportReasonOther;
}

export function numberReportReasonLabel(reason: string): string {
  return reason === 'high'
    ? copy.reportReasonHigh
    : reason === 'low'
      ? copy.reportReasonLow
      : reason === 'wrong_food'
        ? copy.reportReasonWrongFood
        : reason === 'whole_meal'
          ? copy.reportReasonWholeMeal
          : reason === 'too_slow' ||
              reason === 'wrong_numbers' ||
              reason === 'confusing' ||
              reason === 'other'
            ? downReasonLabel(reason)
            : copy.reportReasonOther;
}

export function formatReportDuration(seconds: number): string {
  const whole = Math.max(1, Math.round(seconds));
  if (whole < 60) return `${whole} s`;
  const min = Math.floor(whole / 60);
  const sec = whole % 60;
  return sec === 0 ? `${min} min` : `${min} min ${String(sec).padStart(2, '0')} s`;
}

export type WaitBenchmark = { photo: MealWaitStats | null; typed: MealWaitStats | null };

export function parseWaitBenchmark(data: unknown): WaitBenchmark {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return { photo: null, typed: null };
  const row = data as Record<string, unknown>;
  return {
    photo: parseMealWaitStats(row.photo),
    typed: parseMealWaitStats(row.typed),
  };
}

export function reportSlowerThanP90(
  durationMs: number | null,
  mealKind: string | null,
  bench: WaitBenchmark,
): boolean {
  if (durationMs == null || mealKind == null) return false;
  const stats = mealKind === 'typed' ? bench.typed : mealKind === 'photo' ? bench.photo : null;
  if (!stats || stats.count < 20) return false;
  return durationMs > stats.p90Ms;
}

const TOTAL_KEYS = [
  'thumbs_up',
  'thumbs_down',
  'too_slow_only',
  'data_wrong',
  'other_reason',
  'no_reason',
] as const;

export function feedbackCount(
  totals: AdminFeedbackTotalRow[],
  days: number,
  key: (typeof TOTAL_KEYS)[number],
): number {
  return totals.find((row) => row.days === days && row.key === key)?.count ?? 0;
}

export function feedbackThumbsDownPercent(totals: AdminFeedbackTotalRow[], days: number): number | null {
  const up = feedbackCount(totals, days, 'thumbs_up');
  const down = feedbackCount(totals, days, 'thumbs_down');
  const answers = up + down;
  if (answers === 0) return null;
  return Math.round((100 * down) / answers);
}

export function feedbackTotalColumns(): { key: (typeof TOTAL_KEYS)[number]; label: string }[] {
  return [
    { key: 'thumbs_up', label: copy.feedbackTotalThumbsUp },
    { key: 'thumbs_down', label: copy.feedbackTotalThumbsDown },
    { key: 'too_slow_only', label: copy.feedbackTotalTooSlow },
    { key: 'data_wrong', label: copy.feedbackTotalDataWrong },
    { key: 'other_reason', label: copy.feedbackTotalOther },
    { key: 'no_reason', label: copy.feedbackTotalNoReason },
  ];
}