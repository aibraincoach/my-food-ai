import test from 'node:test';
import assert from 'node:assert/strict';
import { accessSync, readFileSync } from 'node:fs';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');

test('estimate feedback is its own row outside PostActions', () => {
  const actions = read('../src/components/PostActions.tsx');
  const card = read('../src/components/PostCard.tsx');
  assert.doesNotMatch(actions, /ThumbsFeedback/);
  assert.match(card, /EstimateFeedbackRow/);
});

test('traffic card event and queue-traffic listener are gone from feed cards', () => {
  const card = read('../src/components/PostCard.tsx');
  assert.doesNotMatch(card, /queue-traffic/);
  assert.doesNotMatch(card, /currentTraffic/);
  assert.doesNotMatch(card, /PostWaitingStatus/);
  assert.match(card, /<WaitExpectationLines/);
  assert.doesNotMatch(card, /traffic=\{/);
});

test('legacy traffic waiting components are removed', () => {
  for (const path of ['../src/components/PostWaitingStatus.tsx', '../src/lib/posts/post-waiting.ts']) {
    assert.throws(() => accessSync(new URL(path, import.meta.url)), /ENOENT/);
  }
});

test('tick no longer returns a traffic label', () => {
  const route = read('../src/app/api/jobs/tick/route.ts');
  assert.doesNotMatch(route, /traffic/);
  const tick = read('../src/lib/queue/tick.ts');
  assert.doesNotMatch(tick, /getTraffic/);
  assert.match(tick, /countDueQueued/);
});

test('feed cards keep must-stay affordances while waiting copy changed', () => {
  const card = read('../src/components/PostCard.tsx');
  assert.match(read('../src/components/MealWaiting.tsx'), /readPendingItems/);
  for (const needle of ['MealWaiting', 'PostActions', 'PostCaption', 'PostMenu', 'MealReactions', 'Carousel', 'PhotoRail']) {
    assert.match(card, new RegExp(needle));
  }
});

test('estimate feedback sheet skip closes without posting', () => {
  const sheet = read('../src/components/EstimateFeedbackSheet.tsx');
  assert.match(sheet, /estimateSkip/);
  assert.match(sheet, /onClick={close}/);
  const submitBlock = sheet.slice(sheet.indexOf('const submit'), sheet.indexOf('const chars'));
  assert.match(submitBlock, /fetch\(`\/api\/posts/);
});

test('thumbs-up thanks uses the dark bar', () => {
  const thumbs = read('../src/components/ThumbsFeedback.tsx');
  assert.match(thumbs, /estimateThanksSaved/);
  assert.match(thumbs, /bg-text/);
  assert.doesNotMatch(thumbs, /FirstRunHint/);
  const en = JSON.parse(read('../messages/en.json'));
  assert.match(en.postMenu.estimateThanksSaved, /saved/i);
  assert.doesNotMatch(en.postMenu.estimateThanksSaved, /correct/i);
});