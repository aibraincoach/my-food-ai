import {deviceZone, wallClock, wallInstant} from "@/lib/time/zone-rules";
// When a meal was eaten. The reader may log it later than it happened, never in the future, and not
// absurdly long ago.
export const EATEN_AT_FUTURE_SLACK_MS = 5 * 60_000;
export const EATEN_AT_MAX_AGE_MS = 2 * 365 * 24 * 60 * 60_000;

// Returns the normalized ISO instant, or null when the value is not an acceptable time.
export function validEatenAt(value: unknown, now = Date.now()): string | null {
  if (typeof value !== "string" || value.length > 40) return null;
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return null;
  if (time > now + EATEN_AT_FUTURE_SLACK_MS || time < now - EATEN_AT_MAX_AGE_MS) return null;
  return new Date(time).toISOString();
}

// The value a <input type="datetime-local"> expects: the browser's local wall-clock time.
export function toLocalInput(date: Date): string {
  return wallClock(date.getTime(), deviceZone());
}

// A datetime-local value is local wall-clock time without a zone; the app's clock rules turn it into an instant.
export function fromLocalInput(value: string, now = Date.now()): string | null {
  const instant = wallInstant(value, deviceZone());
  return instant === null ? null : validEatenAt(new Date(instant).toISOString(), now);
}
