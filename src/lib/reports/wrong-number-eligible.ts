/** Owner wrong-number report: ready meal with an analysis comment the form can load. */
export function wrongNumberReportEligible(status: string, modelCommentId: string | null | undefined): boolean {
  return status === 'ready' && typeof modelCommentId === 'string' && modelCommentId.length > 0;
}

/** Keep ?report=1 while a re-analysis may finish into a reportable meal. */
export function wrongNumberReportPending(owner: boolean, readOnly: boolean, status: string): boolean {
  return owner && !readOnly && (status === 'queued' || status === 'processing');
}