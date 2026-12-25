import type { BarcodeNutrition, BarcodeProduct } from "./barcode-product";

// Which record a scan uses when both services know the product (#1960). One whole record is used, never a mix of two.
const REQUIRED = ["calories", "protein_g", "carbs_g", "fat_g"] as const;
const known = (n: BarcodeNutrition) => REQUIRED.filter(key => n[key] !== null).length;
const complete = (n: BarcodeNutrition) => known(n) === REQUIRED.length;

/** How far the calories are from what the record's own protein, carbs and fat give, as a share of the calories. */
export function energyMisfit(n: BarcodeNutrition): number {
  const base = 4 * n.protein_g! + 9 * n.fat_g!, fibre = n.fibre_g ?? 0;
  // USDA counts fibre in carbs and European labels don't, so a correct label can sit anywhere between the two.
  const low = base + 4 * Math.max(0, n.carbs_g! - fibre), high = base + 4 * n.carbs_g! + 2 * fibre;
  return Math.max(0, low - n.calories!, n.calories! - high) / Math.max(n.calories!, high, 1);
}

export function chooseProduct(usda: BarcodeProduct | null, off: BarcodeProduct | null): BarcodeProduct | null {
  if (!usda || !off) return usda ?? off;
  const a = usda.per100g, b = off.per100g;
  if (!complete(a) || !complete(b)) return known(b) > known(a) ? off : usda;
  // USDA's record lists more nutrients, so it wins when both say the same. 5 kcal covers rounding on near-zero drinks.
  if (Math.abs(a.calories! - b.calories!) <= Math.max(5, 0.1 * Math.max(a.calories!, b.calories!))) return usda;
  return energyMisfit(b) < energyMisfit(a) ? off : usda;
}

export const completeProduct = (product: BarcodeProduct | null) => Boolean(product && complete(product.per100g));
