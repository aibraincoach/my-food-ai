import assert from 'node:assert/strict';
import test from 'node:test';
import {readdirSync,readFileSync} from 'node:fs';
import {canShareMeal, mealShareUrl, nativeMealShare, privateMealShareUrl, privateShareTargetUrl, privateShareTargets} from '../src/lib/sharing/share.ts';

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


test('private links keep the existing locale-specific targets without public channels', () => {
  assert.deepEqual(privateShareTargets('en'), ['messages', 'whatsapp', 'copy', 'line']);
  assert.deepEqual(privateShareTargets('ja'), ['line', 'messages', 'whatsapp', 'copy']);
  const privateUrl = privateMealShareUrl(secret);
  assert.match(privateShareTargetUrl('messages', privateUrl, 'Meal'), /^sms:\?body=/);
  assert.match(privateShareTargetUrl('messages', privateUrl, 'Meal', true), /^sms:&body=/);
  assert.equal(new URL(privateShareTargetUrl('whatsapp', privateUrl, 'Meal')).hostname, 'wa.me');
  assert.equal(new URL(privateShareTargetUrl('line', privateUrl, 'Meal')).searchParams.get('url'), privateUrl);
  assert.throws(() => privateShareTargetUrl('line', publicUrl, 'Meal'));
  assert.throws(() => privateShareTargetUrl('line', privateUrl + '?unexpected=1', 'Meal'));
});

test('only Save Photo and the nutrition card picture share files through Web Share', () => {
  const root = new URL('../src/', import.meta.url);
  const directCalls = readdirSync(root, {recursive: true}).filter(file => /\.tsx?$/.test(file) &&
    /\b(?:navigator|platform)\.share\s*(?:\?\.)?\(/.test(readFileSync(new URL(file, root), 'utf8')));
  assert.deepEqual(directCalls.sort(), ['components/SavePhoto.tsx', 'lib/sharing/share-card.ts', 'lib/sharing/share.ts']);
  assert.match(readFileSync(new URL('lib/sharing/share.ts', root), 'utf8'), /launchShare\(\{title, url\}, platform\)/);
  // The card picture is shared as one PNG file with no link; that is the point (#1395 Round 74).
  assert.match(readFileSync(new URL('lib/sharing/share-card.ts', root), 'utf8'), /platform\.share\(\{files: \[file\]\}\)/);
});
