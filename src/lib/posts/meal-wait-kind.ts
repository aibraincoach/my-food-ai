import type { MealWaitKind } from './wait-time';

export function mealWaitKindFromPost(post: {
  photoUrl?: string | null;
  slides?: ReadonlyArray<{ kind?: string }>;
}): MealWaitKind {
  if (post.photoUrl) return 'photo';
  if (post.slides?.some((slide) => slide.kind === 'photo')) return 'photo';
  return 'typed';
}