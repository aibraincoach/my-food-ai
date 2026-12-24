// #1920: one cause rule for meals waiting on the USDA food database.
// While a meal waits, requeue_rate_limited_job stores 'fdc: outage waiting'
// for a USDA outage and 'fdc: rate limited' for a real 429. Everything that
// names the cause reads these two values through here.
export type FdcWaitCause = 'down' | 'busy';
export const FDC_OUTAGE_WAITING = 'fdc: outage waiting';
export const FDC_RATE_LIMITED = 'fdc: rate limited';

// A not-finished meal's cause: down, busy, or none (ordinary processing or waiting for a reply).
export function fdcWaitCause(failReason?: string | null): FdcWaitCause | null {
  if (failReason === FDC_OUTAGE_WAITING) return 'down';
  if (failReason === FDC_RATE_LIMITED) return 'busy';
  return null;
}

// A day's cause: down if any of its waiting meals is down, else busy if any is busy, else none.
export function dayWaitCause(causes: (FdcWaitCause | null | undefined)[]): FdcWaitCause | null {
  if (causes.includes('down')) return 'down';
  if (causes.includes('busy')) return 'busy';
  return null;
}
