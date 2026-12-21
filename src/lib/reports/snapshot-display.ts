/** Round 65 admin open view: meal total kcal from the saved report snapshot only. */
export function reportedNutrition(snapshot: unknown): {calories: number | null} {
  const snap = snapshot && typeof snapshot === 'object' ? snapshot as {total?: {calories?: number | null}} : null;
  const calories = typeof snap?.total?.calories === 'number' ? snap.total.calories : null;
  return {calories};
}