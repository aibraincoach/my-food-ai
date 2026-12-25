// How a stored item names the published record its numbers came from. USDA records keep their plain number.
export type TableSource = 'mext' | 'uk' | 'canada';
export type TableRef = `${TableSource}:${string}`;
const TABLE_REF = /^(?:(mext):[0-9]{5}|(uk):[0-9A-Za-z-]{1,20}|(canada):[0-9]{1,20})$/;
/** The table outside USDA that a stored reference names, or null. */
export function tableSource(ref: unknown): TableSource | null {
  const match = typeof ref === 'string' ? TABLE_REF.exec(ref) : null;
  return match ? (match[1] ?? match[2] ?? match[3]) as TableSource : null;
}
export const isTableRef = (ref: unknown): ref is TableRef => tableSource(ref) !== null;
export const isFoodRef = (ref: unknown): ref is string => typeof ref === 'string' && (/^[1-9]\d*$/.test(ref) || isTableRef(ref));
/** The credit each table's licence asks for, as a message in `card`. */
export const CREDIT_KEYS = {mext: 'mextAttribution', uk: 'ukAttribution', canada: 'canadaAttribution'} as const satisfies Record<TableSource, string>;
/** The tables outside USDA behind these items, once each, in a fixed order. Each asks for a credit. */
export function tableCredits(items: readonly {source_ref?: unknown}[]): TableSource[] {
  const used = new Set(items.map(item => tableSource(item.source_ref)));
  return (['mext', 'uk', 'canada'] as const).filter(source => used.has(source));
}
