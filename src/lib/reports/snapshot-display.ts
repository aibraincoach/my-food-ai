type ItemRow = {id?: string; name?: string; calories?: number | null; protein_g?: number | null; carbs_g?: number | null; fat_g?: number | null};

export function reportedNutrition(snapshot: unknown, targetItemId: string | null) {
  const snap = snapshot && typeof snapshot === 'object' ? snapshot as {total?: {calories?: number | null; protein_g?: number | null; carbs_g?: number | null; fat_g?: number | null}; items?: unknown} : null;
  const items = Array.isArray(snap?.items) ? snap.items.filter((row): row is ItemRow => Boolean(row) && typeof row === 'object') : [];
  const macros = (row: {calories?: number | null; protein_g?: number | null; carbs_g?: number | null; fat_g?: number | null}) => ({
    calories: typeof row.calories === 'number' ? row.calories : null,
    protein_g: typeof row.protein_g === 'number' ? row.protein_g : null,
    carbs_g: typeof row.carbs_g === 'number' ? row.carbs_g : null,
    fat_g: typeof row.fat_g === 'number' ? row.fat_g : null,
  });
  if (!targetItemId) {
    const total = snap?.total ?? {};
    return {foodLabel: 'whole_meal' as const, ...macros(total)};
  }
  const item = items.find(row => row.id === targetItemId);
  return {foodLabel: typeof item?.name === 'string' && item.name.trim() ? item.name.trim() : 'item', ...macros(item ?? {})};
}

export function reportedMacroLine(nutrition: ReturnType<typeof reportedNutrition>) {
  const parts: string[] = [];
  if (typeof nutrition.calories === 'number') parts.push(`${nutrition.calories} kcal`);
  if (typeof nutrition.protein_g === 'number') parts.push(`${nutrition.protein_g} g protein`);
  if (typeof nutrition.carbs_g === 'number') parts.push(`${nutrition.carbs_g} g carbs`);
  if (typeof nutrition.fat_g === 'number') parts.push(`${nutrition.fat_g} g fat`);
  return parts.join(' · ');
}