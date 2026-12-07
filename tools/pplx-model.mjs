// Normalize comparison keys only; picker/request/answer labels in receipts stay raw.
// Perplexity's exact known pair: Gemini 4 Neon <-> geminineon.
export const normModel = (value) => String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '').replace(/^gemini4neon$/, 'geminineon');
// The known Neon pair must match exactly; preserve the generic rule for other models.
export function sameModel(a, b) {
  const x = normModel(a), y = normModel(b), short = Math.min(x.length, y.length);
  if (x === 'geminineon' || y === 'geminineon') return x === y;
  return Boolean(x && y && (x === y || (short >= 6 && (x.includes(y) || y.includes(x)))));
}
