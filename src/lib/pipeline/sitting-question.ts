import type {NeedsInput} from './needs-input';

const SITTING_MS = 45 * 60 * 1000;
export function sittingWindow(eatenAt: string): {from: string; to: string} | null {
  const time = Date.parse(eatenAt);
  return Number.isFinite(time) ? {
    from: new Date(time - SITTING_MS).toISOString(),
    to: new Date(time + SITTING_MS).toISOString(),
  } : null;
}

function words(food: string): string[] {
  return (food.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])
    .map(word => word.replace(/(?:es|s)$/, ''));
}

// The option must occur as a complete word sequence, never inside another food.
export function foodWordsMatch(food: string, other: string): boolean {
  const wanted = words(food), available = words(other);
  return wanted.length > 0 && wanted.every(Boolean) && available.some((_, start) =>
    wanted.every((word, offset) => word === available[start + offset]));
}

export function filterSittingQuestion(
  question: NeedsInput | null | undefined,
  namedFoods: string[],
  sittingFoods: string[],
): NeedsInput | null | undefined {
  if (!question || question.short !== 'Clarification needed' || !namedFoods.length) return question;
  const extraFoods = question.options.filter(option =>
    !namedFoods.some(name => foodWordsMatch(option, name)));
  // No evidence of an extra food is not evidence that a question is redundant.
  return extraFoods.length > 0 && extraFoods.every(option =>
    sittingFoods.some(food => foodWordsMatch(option, food))) ? null : question;
}
