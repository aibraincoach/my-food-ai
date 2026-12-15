import assert from 'node:assert/strict';
import test from 'node:test';
import {canShareMeal, mealShareUrl, nativeMealShare, privateMealShareUrl} from '../src/lib/sharing/share.ts';

const publicUrl = mealShareUrl('AbCd2345');
const secret = 'AbCdEfGhJkMnPqRsTuVwXy';

test('canonical public and private links stay on their own validated routes', () => {
  assert.equal(new URL(publicUrl).pathname, '/m/AbCd2345');
  assert.equal(new URL(privateMealShareUrl(secret)).pathname, '/s/' + secret);
  for (const invalid of ['', '../url', 'AbCd2345?from=spam']) {
    assert.throws(() => mealShareUrl(invalid));
    assert.throws(() => privateMealShareUrl(invalid));
  }
});

test('detects support using just the public meal URL', () => {
  const checks = [];
  assert.equal(canShareMeal(publicUrl, {share() {}, canShare(data) { checks.push(data); return true; }}), true);
  assert.deepEqual(checks, [{url: publicUrl}]);
  assert.equal(canShareMeal(publicUrl, {}), false);
  assert.equal(canShareMeal(publicUrl, {share() {}}), false);
  assert.equal(canShareMeal(publicUrl, {share() {}, canShare: () => false}), false);
  assert.equal(canShareMeal(publicUrl, {share() {}, canShare() { throw Error('denied'); }}), false);
});

test('starts the native sheet immediately with only title and link', async () => {
  const calls = [];
  const completion = nativeMealShare(publicUrl, 'Meal', {share: async data => { calls.push(data); }});
  assert.deepEqual(calls, [{title: 'Meal', url: publicUrl}]);
  assert.equal(await completion, 'shared');
});

test('native cancellation is quiet and a real failure propagates', async () => {
  const cancel = new DOMException('Share canceled', 'AbortError');
  assert.equal(await nativeMealShare(publicUrl, 'Meal', {share: async () => { throw cancel; }}), 'cancelled');
  const denied = new DOMException('Permission denied', 'NotAllowedError');
  await assert.rejects(nativeMealShare(publicUrl, 'Meal', {share: async () => { throw denied; }}), error => error === denied);
});
