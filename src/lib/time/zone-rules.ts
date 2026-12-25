/**
 * #1997: these places stopped changing their clocks in 2026. A browser or server with older rules still moves them, so
 * from the moment of the last change the app uses this table and not the machine's rules. Both sides read the same
 * table. Source: the official time zone release 2026e (data.iana.org/time-zones/tzdb/NEWS), compared with 2026a for every
 * zone from 2026 to 2035. tests/zone-rules.test.mjs fails when a newer Node knows a change this table doesn't. When the browsers people use all have the new rules, the table can go.
 */
export const LAST_CHANGE: Record<string, [from: number, offsetMinutes: number]> = {
  'America/Edmonton': [Date.UTC(2026, 2, 8, 9), -360],
  'America/Inuvik': [Date.UTC(2026, 2, 8, 9), -360],
  'America/Vancouver': [Date.UTC(2026, 2, 8, 10), -420],
  'America/Winnipeg': [Date.UTC(2026, 2, 8, 8), -300],
  'Africa/Casablanca': [Date.UTC(2026, 8, 20, 1), 0],
  'Africa/El_Aaiun': [Date.UTC(2026, 8, 20, 1), 0],
};
// Older names a phone may still report for the same places.
const SAME: Record<string, string> = {
  'America/Yellowknife': 'America/Edmonton', 'Canada/Mountain': 'America/Edmonton', 'Canada/Pacific': 'America/Vancouver',
  'Canada/Central': 'America/Winnipeg', 'America/Rainy_River': 'America/Winnipeg',
};
const DAY = 86_400_000;

const formats = new Map<string, Intl.DateTimeFormat>();
/** Minutes ahead of UTC by this machine's own rules. */
export function ownOffset(instant: number, zone: string): number {
  let format = formats.get(zone);
  if (!format) formats.set(zone, format = new Intl.DateTimeFormat('sv', {timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'}));
  const parts = format.formatToParts(instant), n = (type: string) => Number(parts.find(part => part.type === type)!.value);
  return (Date.UTC(n('year'), n('month') - 1, n('day'), n('hour'), n('minute'), n('second')) - Math.floor(instant / 1000) * 1000) / 60_000;
}

function fixed(instant: number, zone: string): number | null {
  const change = LAST_CHANGE[SAME[zone] ?? zone];
  return change && instant >= change[0] ? change[1] : null;
}
export function offsetMinutes(instant: number, zone: string): number {return fixed(instant, zone) ?? ownOffset(instant, zone);}

/** What to give Intl so that it prints this instant by the rules above: the instant already moved, printed as UTC. */
export function clockIn(value: Date | number, zone: string): {value: Date | number; timeZone: string} {
  const instant = Number(value), offset = fixed(instant, zone);
  return offset === null ? {value, timeZone: zone} : {value: instant + offset * 60_000, timeZone: 'UTC'};
}
/** "2026-12-25T06:00" as the clock shows it in this zone. */
export function wallClock(instant: number, zone: string): string {
  return new Date(instant + offsetMinutes(instant, zone) * 60_000).toISOString().slice(0, 16);
}
/** The instant of a clock time. A time that happens twice is the first; one that is skipped moves on by the gap. */
export function wallInstant(wall: string, zone: string): number | null {
  const asUtc = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(wall) ? Date.parse(wall + ':00Z') : NaN;
  if (!Number.isFinite(asUtc) || new Date(asUtc).toISOString().slice(0, 16) !== wall) return null;
  const before = offsetMinutes(asUtc - DAY, zone), after = offsetMinutes(asUtc + DAY, zone);
  for (const offset of [Math.max(before, after), Math.min(before, after)]) {
    const instant = asUtc - offset * 60_000;
    if (offsetMinutes(instant, zone) === offset) return instant;
  }
  return asUtc - before * 60_000;
}

export const deviceZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
/** The person's calendar day at this moment, "2026-12-25". */
export function deviceDay(at: Date | number): string {return wallClock(Number(at), deviceZone()).slice(0, 10);}
export function nextDeviceMidnight(now: number): number {
  const tomorrow = new Date(Date.parse(deviceDay(now)) + DAY).toISOString().slice(0, 10);
  return wallInstant(`${tomorrow}T00:00`, deviceZone())!;
}
