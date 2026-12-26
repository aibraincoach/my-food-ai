// #1597: one rule for waiting-card lines (Home, Profile, meal page).
import { FDC_OUTAGE_WAITING, FDC_RATE_LIMITED } from './fdc-wait';
import { mealWaitCopy, type MealWaitCopy, type MealWaitStats } from './wait-time';

export type PushPermissionView = 'on' | 'prompt' | 'denied' | 'unsupported';

export type WaitStateInput = {
  status: 'queued' | 'processing' | 'needs_input' | 'ready' | 'failed';
  failReason?: string | null;
  mealKind: 'photo' | 'typed';
  waitStats?: MealWaitStats | null;
  /** Elapsed since the person submitted this meal (ms). */
  waitedMs?: number;
  push: PushPermissionView;
  /** Meal is waiting on a clarification answer. */
  waitingOnAnswer?: boolean;
  uploading?: boolean;
};

export type WaitStateLines = {
  workingOut: boolean;
  waitCopy: MealWaitCopy;
  takingLonger: boolean;
  databaseMessage: 'databaseOutage' | 'databaseBusy' | null;
  leaveLine:
    | 'leaveNotifyOn'
    | 'leaveNotifyPrompt'
    | 'leaveNotifyBlocked'
    | 'longerNotifyOn'
    | 'longerNotifyOff'
    | 'longerNotifyOffer'
    | null;
  showTurnOn: boolean;
  showTips: boolean;
};

export function waitStateLines(input: WaitStateInput): WaitStateLines {
  const outage = input.failReason === FDC_OUTAGE_WAITING;
  const busy = input.failReason === FDC_RATE_LIMITED;
  const hideTiming = outage || busy || input.waitingOnAnswer || input.uploading;
  const waitStats = hideTiming ? null : input.waitStats ?? null;
  const waitCopy = mealWaitCopy(waitStats);
  const p90Ms = waitStats && waitStats.count >= 20 ? waitStats.p90Ms : null;
  const takingLonger =
    !hideTiming &&
    typeof input.waitedMs === 'number' &&
    p90Ms !== null &&
    input.waitedMs > p90Ms;

  let leaveLine: WaitStateLines['leaveLine'] = null;
  const waiting = !input.uploading && input.status !== 'failed' && input.status !== 'ready';
  if (waiting && takingLonger) leaveLine = input.push === 'on' ? 'longerNotifyOn' : input.push === 'prompt' ? 'longerNotifyOffer' : 'longerNotifyOff';
  else if (waiting) {
    if (input.push === 'on') leaveLine = 'leaveNotifyOn';
    else if (input.push === 'prompt') leaveLine = 'leaveNotifyPrompt';
    else leaveLine = 'leaveNotifyBlocked'; // unsupported, denied, or blocked browser
  }

  return {
    workingOut: !input.uploading && input.status !== 'failed',
    waitCopy: takingLonger ? { show: false } : waitCopy,
    takingLonger,
    databaseMessage: outage ? 'databaseOutage' : busy ? 'databaseBusy' : null,
    leaveLine,
    showTurnOn: waiting && input.push === 'prompt',
    showTips: !hideTiming && !takingLonger,
  };
}