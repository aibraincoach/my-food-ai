// #1920 (Round 107 §5): which lines a not-finished meal card shows under its foods.
// Down (USDA outage): only the outage line. Busy (real 429): the busy line then the
// working-out line, no traffic line. Ordinary wait: working-out and traffic lines.
import { FDC_OUTAGE_WAITING, FDC_RATE_LIMITED } from "./fdc-wait";

export type PostWaitingView = {
  message: 'databaseOutage' | 'databaseBusy' | null;
  workingOut: boolean;
  traffic: boolean;
};

export function postWaitingView(failReason?: string | null): PostWaitingView {
  if (failReason === FDC_OUTAGE_WAITING) return { message: 'databaseOutage', workingOut: false, traffic: false };
  if (failReason === FDC_RATE_LIMITED) return { message: 'databaseBusy', workingOut: true, traffic: false };
  return { message: null, workingOut: true, traffic: true };
}
