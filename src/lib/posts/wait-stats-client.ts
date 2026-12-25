'use client';

import { parseMealWaitStats, type MealWaitStats } from './wait-time';

export type ClientWaitStats = {
  photo: MealWaitStats | null;
  typed: MealWaitStats | null;
  hintsSeen: string[];
  mealCount: number;
};

let cached: ClientWaitStats | null = null;
const listeners = new Set<() => void>();

export function currentWaitStats(): ClientWaitStats | null {
  return cached;
}

export function subscribeWaitStats(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function publishWaitStats(payload: unknown): void {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return;
  const value = payload as Record<string, unknown>;
  cached = {
    photo: parseMealWaitStats(value.photo),
    typed: parseMealWaitStats(value.typed),
    hintsSeen: Array.isArray(value.hintsSeen)
      ? value.hintsSeen.filter((entry): entry is string => typeof entry === 'string')
      : [],
    mealCount: typeof value.mealCount === 'number' && value.mealCount >= 0 ? value.mealCount : 0,
  };
  for (const listener of listeners) listener();
}