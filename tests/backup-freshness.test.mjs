import test from 'node:test';
import assert from 'node:assert/strict';
import {latestHeartbeatDate, isStale, parseCalendarDate, failureCommentAllowed, TEAM_AUTHOR, STALE_HOURS} from '../scripts/backup-freshness.mjs';

// #1869: the off-host check raises the backup-failed alert for a stale or missing
// date and stays quiet for a fresh one. Only a UTC date posted by the team
// account and not later than today counts.
const TEAM = TEAM_AUTHOR;
const entry = (body, login = TEAM) => ({login, body});

test('strict UTC calendar dates only: an impossible date is refused', () => {
  assert.equal(parseCalendarDate('2026-12-17'), '2026-12-17');
  assert.equal(parseCalendarDate(' 2026-12-16 '), '2026-12-16');
  assert.equal(parseCalendarDate('2026-02-31'), null);
  assert.equal(parseCalendarDate('2026-13-01'), null);
  assert.equal(parseCalendarDate('not a date'), null);
});

test('the newest heartbeat date counts only the team account, and never a future date', () => {
  const today = '2026-12-17';
  assert.equal(latestHeartbeatDate([entry('2026-12-15'), entry('2026-12-17')], today), '2026-12-17');
  // A date posted by another account is ignored, even if newer.
  assert.equal(latestHeartbeatDate([entry('2026-12-15'), entry('2026-12-17', 'someone-else')], today), '2026-12-15');
  // A future date from the team account is ignored (it must not silence the alert).
  assert.equal(latestHeartbeatDate([entry('2026-12-15'), entry('2099-01-01')], today), '2026-12-15');
  assert.equal(latestHeartbeatDate([entry('2099-01-01')], today), null);
  // An impossible date is ignored.
  assert.equal(latestHeartbeatDate([entry('2026-02-31'), entry('2026-12-14')], today), '2026-12-14');
  assert.equal(latestHeartbeatDate([], today), null);
});

test('a fresh date (tonight at 00:43 UTC) is not stale; a missing or old date is', () => {
  const now = new Date('2026-12-17T18:00:00Z');
  assert.equal(STALE_HOURS, 26);
  assert.equal(isStale('2026-12-17', now), false, 'today\'s run is fresh');
  assert.equal(isStale(null, now), true, 'no heartbeat ever raised');
  assert.equal(isStale('2026-12-15', now), true, 'two days old is stale');
  assert.equal(isStale('2026-12-16', new Date('2026-12-17T01:00:00Z')), false, 'inside the 26h window before the 00:43 slot');
  assert.equal(isStale('2026-12-16', new Date('2026-12-17T03:00:00Z')), true, 'missing the 00:43 slot by more than 26h is stale');
});

test('while stale, the failure issue gets at most one comment a UTC day', () => {
  const today = '2026-12-17';
  assert.equal(failureCommentAllowed([], today), true, 'no comment yet today');
  assert.equal(failureCommentAllowed(['2026-12-16'], today), true, 'only yesterday\'s comment exists');
  assert.equal(failureCommentAllowed(['2026-12-16', '2026-12-17'], today), false, 'already commented today');
});
