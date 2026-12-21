type ItemRow = {id?: string; name?: string; calories?: number | null};

export function reportedNutrition(snapshot: unknown, targetItemId: string | null) {
  const snap = snapshot && typeof snapshot === 'object' ? snapshot as {total?: {calories?: number | null; protein_g?: number | null; carbs_g?: number | null; fat_g?: number | null}; items?: unknown} : null;
  const items = Array.isArray(snap?.items) ? snap.items.filter((row): row is ItemRow => Boolean(row) && typeof row === 'object') : [];
  if (!targetItemId) {
    const total = snap?.total;
    return {foodLabel: 'whole_meal' as const, calories: typeof total?.calories === 'number' ? total.calories : null, protein_g: typeof total?.protein_g === 'number' ? total.protein_g : null, carbs_g: typeof total?.carbs_g === 'number' ? total.carbs_g : null, fat_g: typeof total?.fat_g === 'number' ? total.fat_g : null};
  }
  const item = items.find(row => row.id === targetItemId);
  return {foodLabel: typeof item?.name === 'string' && item.name.trim() ? item.name.trim() : 'item', calories: typeof item?.calories === 'number' ? item.calories : null, protein_g: null, carbs_g: null, fat_g: null};
}