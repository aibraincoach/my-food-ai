/** Push and Notifications: finished meal where the report form can open (comment optional on the meal). */
export function wrongNumberReportEligible(status: string): boolean {
  return status === 'ready';
}

/** Keep ?report=1 while a re-analysis may finish into a reportable meal. */
export function wrongNumberReportPending(owner: boolean, readOnly: boolean, status: string): boolean {
  return owner && !readOnly && (status === 'queued' || status === 'processing');
}