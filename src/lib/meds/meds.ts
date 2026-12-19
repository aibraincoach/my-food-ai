// Meds & vitamins entries (#1827 Part B): a record that is not a meal or a drink.
// No calories, no macros, no audience. Pure helpers shared by the sheet, the
// routes and the day readers.

export const MED_UNITS = ['mg', 'mcg', 'g', 'IU', 'mL', 'tablet', 'capsule', 'dose'] as const;
export type MedUnit = (typeof MED_UNITS)[number];
export type MedEntry = { id: string; name: string; amount: number; unit: MedUnit; takenAt: string };
export type MedInput = { name: string; amount: number; unit: MedUnit; taken_at: string };

export const MED_NAME_MAX = 60;
export const MED_FUTURE_SLACK_MS = 60 * 60 * 1000;
export const MED_RECENT_LIMIT = 8;

export function validMedName(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const name = value.trim();
  if (!name || name.includes('\0') || [...name].length > MED_NAME_MAX) return null;
  return name;
}

export function validMedAmount(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null;
  return value;
}

export function validMedUnit(value: unknown): value is MedUnit {
  return typeof value === 'string' && (MED_UNITS as readonly string[]).includes(value);
}

// No later than now plus one hour; earlier times are allowed.
export function validMedTakenAt(value: unknown, now = Date.now()): string | null {
  if (typeof value !== 'string' || value.length > 40) return null;
  const time = Date.parse(value);
  if (!Number.isFinite(time) || time > now + MED_FUTURE_SLACK_MS) return null;
  return new Date(time).toISOString();
}

export function parseMedInput(input: unknown, now = Date.now()): MedInput | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const body = input as Record<string, unknown>;
  const name = validMedName(body.name);
  const amount = validMedAmount(body.amount);
  const unit = validMedUnit(body.unit) ? body.unit : null;
  const takenAt = validMedTakenAt(body.taken_at === undefined ? new Date(now).toISOString() : body.taken_at, now);
  if (name === null || amount === null || unit === null || takenAt === null) return null;
  return { name, amount, unit, taken_at: takenAt };
}

// Amount as typed in the sheet: a positive number, decimals allowed (0.5).
export function parseMedAmountInput(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d+(?:\.\d+)?$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return Number.isFinite(value) && value > 0 ? value : null;
}

// The sheet's datetime-local value: present, parseable and no later than now + 1h.
export function validMedTimeInput(value: string, now = Date.now()): boolean {
  if (typeof value !== 'string' || !value.trim()) return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && time <= now + MED_FUTURE_SLACK_MS;
}

// Save stays off until name and amount are filled, the amount is a number, and
// (when the sheet passes its time field) the time is valid and not too far ahead.
export function medEntrySaveEnabled(name: string, amountText: string, timeValue?: string, now = Date.now()): boolean {
  return validMedName(name) !== null && parseMedAmountInput(amountText) !== null
    && (timeValue === undefined || validMedTimeInput(timeValue, now));
}

// The person's own last distinct names, newest first, capped at eight.
export function recentNames(rows: readonly { name: string }[], limit = MED_RECENT_LIMIT): string[] {
  const names: string[] = [];
  for (const row of rows) {
    const name = typeof row.name === 'string' ? row.name.trim() : '';
    if (name && !names.includes(name)) {
      names.push(name);
      if (names.length === limit) break;
    }
  }
  return names;
}

export function sortMedEntries<T extends { takenAt: string; id: string }>(entries: readonly T[]): T[] {
  return [...entries].sort((a, b) => a.takenAt.localeCompare(b.takenAt) || a.id.localeCompare(b.id));
}

export function medEntryRow(row: { id: string; name: string; amount: number | string; unit: string; taken_at: string }): MedEntry {
  return { id: row.id, name: row.name, amount: Number(row.amount), unit: row.unit as MedUnit, takenAt: row.taken_at };
}
