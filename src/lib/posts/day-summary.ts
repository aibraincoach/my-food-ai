// #1920 (Round 107 §6): the day page's summary and notice copy rules in one place.
import type { LoggedDay } from "./days";

export type DaySummaryView = {
  key: 'consumedSummary' | 'consumedSoFarSummary' | 'waitingDatabaseSummary';
  params: { count: number; pending?: 'yes' | 'no'; unfinished?: number; waiting?: number };
  notice: { key: 'dayOutageDown' | 'dayOutageBusy'; count: number } | null;
};

export function daySummaryView(day: Pick<LoggedDay, 'posts' | 'pending' | 'cause'>): DaySummaryView {
  const pending = day.pending ?? 0;
  const ready = day.posts.length;
  const cause = day.cause ?? null;
  const view: DaySummaryView = pending > 0 && ready > 0
    ? { key: 'consumedSoFarSummary', params: { count: ready, waiting: pending }, notice: null }
    : pending > 0 && ready === 0 && cause
      ? { key: 'waitingDatabaseSummary', params: { count: pending }, notice: null }
      : { key: 'consumedSummary', params: { count: ready, pending: pending ? 'yes' : 'no', unfinished: pending }, notice: null };
  if (pending > 0 && cause) view.notice = { key: cause === 'down' ? 'dayOutageDown' : 'dayOutageBusy', count: pending };
  return view;
}
