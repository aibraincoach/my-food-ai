// Only the stored reason prefix chooses public copy; diagnostics stay private.
export function failureMessageKey(reason?: string | null): 'failureLeftoversQuantity' | 'failureLeftoversMismatch' | 'failureDatabaseBusy' | 'failureDatabaseUnavailable' | 'failureAnalysisRefused' | 'failureMeal' | 'capture.error_addfb9998f48' {
  if (reason==='leftovers_quantity_unrepresentable') return 'failureLeftoversQuantity';
  if (reason==='leftovers_photo_mismatch') return 'failureLeftoversMismatch';
  if (reason?.startsWith('correction:')) return 'capture.error_addfb9998f48';
  if (reason==='fdc: unavailable') return 'failureDatabaseUnavailable';
  if (reason?.startsWith('fdc:')) return 'failureDatabaseBusy';
  if (reason?.startsWith('meta:')) return 'failureAnalysisRefused';
  return 'failureMeal';
}
