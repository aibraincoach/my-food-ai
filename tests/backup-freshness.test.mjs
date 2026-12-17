import test from 'node:test';
import assert from 'node:assert/strict';
import {latestHeartbeatDate, isStale, STALE_HOURS} from '../scripts/backup-freshness.mjs';

// #1869: the off-host check raises the backup-failed alert for a stale or missing
// date and stays quiet for a fresh one. Only a UTC date is read.
test('the newest heartbeat date is picked from date-only comments', () => {
  assert.equal(latestHeartbeatDate(['2026-12-15', '2026-12-17', 'note', ' 2026-12-16 ']), '2026-12-17');
  assert.equal(latestHeartbeatDate(['not a date', '2026-13-40', '']), null);
  assert.equal(latestHeartbeatDate([]), null);
});

test('a fresh date (tonight at 00:43 UTC) is not stale; a missing or old date is', () => {
  const now = new Date('2026-12-17T18:00:00Z');
  assert.equal(STALE_HOURS, 26);
  assert.equal(isStale('2026-12-17', now), false, 'today\'s run is fresh');
  assert.equal(isStale(null, now), true, 'no heartbeat ever raised');
  assert.equal(isStale('2026-12-15', now), true, 'two days old is stale');
  assert.equal(isStale('2026-12-16', new Date('2026-12-17T01:00:00Z')), false, 'yesterday\'s date is still inside the 26h window before its 00:43 slot');
  assert.equal(isStale('2026-12-16', new Date('2026-12-17T03:00:00Z')), true, 'missing the 00:43 slot by more than 26h from the last date is stale');
});
