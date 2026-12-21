// #1468: pure rules for the Report a wrong number sheet (Round 53B).
export type ReportPhase = 'loading' | 'form' | 'sending' | 'sent' | 'failed' | 'loadFailed' | 'stale' | 'gone';
export type ReportChoice = {food: string; reason: string; note: string};
export type ReportRevision = {modelCommentId: string; fingerprint: string};

/** The sheet opens with Whole meal and Something else chosen so Send works at once (two taps). */
export function initialReportChoice(): ReportChoice {
  return {food: 'whole', reason: 'other', note: ''};
}

/** Counts like the server: characters, not UTF-16 units, capped at 280. */
export function clampReportNote(value: string): string {
  return Array.from(value).slice(0, 280).join('');
}

export function reportOutcome(status: number): 'sent' | 'stale' | 'gone' | 'failed' {
  if (status === 201 || status === 200) return 'sent';
  if (status === 409) return 'stale';
  if (status === 404) return 'gone';
  return 'failed';
}

export function buildReportRequest(requestId: string, revision: ReportRevision, choice: ReportChoice) {
  return {
    requestId,
    modelCommentId: revision.modelCommentId,
    fingerprint: revision.fingerprint,
    kind: 'numbers' as const,
    targetItemId: choice.food === 'whole' ? null : choice.food,
    reason: choice.reason,
    note: clampReportNote(choice.note),
  };
}
