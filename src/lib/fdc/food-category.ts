// Shared parser for USDA search, detail and barcode reference shapes.
export function foodCategory(payload: Record<string, unknown>): string | undefined {
  const categoryField = payload.foodCategory;
  const survey = payload.wweiaFoodCategory as { wweiaFoodCategoryDescription?: unknown } | undefined;
  const category = typeof categoryField === "string" ? categoryField
    : categoryField && typeof categoryField === "object" ? (categoryField as { description?: unknown }).description : undefined;
  const value = category ?? survey?.wweiaFoodCategoryDescription ?? payload.brandedFoodCategory;
  return typeof value === "string" && value.trim() ? value.trim().toLowerCase() : undefined;
}
