import type {FdcFood} from './client';

// Narrow plural alternatives, shared with the approved sitting-question policy.
// Keep the original spelling: matching is intersection, never destructive stemming.
function forms(word: string): Set<string> {
  const result = new Set([word]);
  if (word.length >= 4 && word.endsWith('s') && !/(ss|us)$/.test(word)) result.add(word.slice(0, -1));
  if (/(s|x|z|ch|sh|o)es$/.test(word)) result.add(word.slice(0, -2));
  if (word.length >= 5 && word.endsWith('ies')) result.add(word.slice(0, -3) + 'y');
  return result;
}
const words = (text: string) => text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
function containsComponent(text: string, component: string): boolean {
  const haystack = words(text), needle = words(component);
  return needle.length > 0 && haystack.some((_, index) => needle.every((word, offset) => {
    const actual = haystack[index + offset];
    return actual !== undefined && [...forms(word)].some(form => forms(actual).has(form));
  }));
}
export function validMainComponents(value: unknown): value is string[] {
  return Array.isArray(value) && value.length >= 1 && value.length <= 3
    && value.every(component => typeof component === 'string' && words(component).length > 0)
    && new Set(value.map(component => words(component).join(' '))).size === value.length;
}
// Only candidate text is evidence; model output describes the target, not the record.
export function hasMainComponents(food: Pick<FdcFood, 'description' | 'additionalDescriptions'>, components: unknown): boolean {
  return validMainComponents(components) && components.every(component =>
    containsComponent(food.description, component) || containsComponent(food.additionalDescriptions ?? '', component));
}
