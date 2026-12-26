import type { ReportRevision } from './submit';

export type EstimateFeedbackChoice = { reasons: string[]; note: string };

export function buildEstimateFeedbackRequest(
  requestId: string,
  revision: ReportRevision,
  choice: EstimateFeedbackChoice,
) {
  const reasons = choice.reasons.filter(Boolean);
  return {
    requestId,
    modelCommentId: revision.modelCommentId,
    fingerprint: revision.fingerprint,
    kind: 'down' as const,
    targetItemId: null,
    reason: reasons[0] ?? 'other',
    reasons,
    note: choice.note,
  };
}