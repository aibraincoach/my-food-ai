import test from 'node:test';
import assert from 'node:assert/strict';
import { mealWaitCopy, minutesFromMs, parseMealWaitStats } from '../src/lib/posts/wait-time.ts';

test('meal wait copy hides under twenty meals and rounds minutes up', () => {
  assert.deepEqual(mealWaitCopy(null), { show: false });
  assert.deepEqual(mealWaitCopy({ kind: 'photo', count: 19, medianMs: 60_000, p90Ms: 180_000 }), { show: false });
  assert.deepEqual(mealWaitCopy({ kind: 'typed', count: 20, medianMs: 59_000, p90Ms: 120_000 }), {
    show: true,
    typicalMinutes: 1,
    withinMinutes: 2,
  });
  assert.equal(minutesFromMs(1), 1);
  assert.equal(minutesFromMs(60_001), 2);
});

test('parseMealWaitStats rejects malformed values', () => {
  assert.equal(parseMealWaitStats({ kind: 'photo', count: 20, medianMs: 1000, p90Ms: 500 }), null);
  assert.deepEqual(parseMealWaitStats({ kind: 'photo', count: 25, medianMs: 1000, p90Ms: 2000 }), {
    kind: 'photo',
    count: 25,
    medianMs: 1000,
    p90Ms: 2000,
  });
});