import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');

test('traffic card event and queue-traffic listener are gone from feed cards', () => {
  const card = read('../src/components/PostCard.tsx');
  assert.doesNotMatch(card, /queue-traffic/);
  assert.doesNotMatch(card, /currentTraffic/);
  assert.doesNotMatch(card, /PostWaitingStatus/);
  assert.match(card, /<WaitExpectationLines/);
  assert.doesNotMatch(card, /traffic=\{/);
});

test('PostWaitingStatus is a thin wrapper over wait-state, without traffic props', () => {
  const waiting = read('../src/components/PostWaitingStatus.tsx');
  assert.doesNotMatch(waiting, /traffic/);
  assert.match(waiting, /postWaitingView/);
});

test('post-waiting exports only database down/busy lines for #1920', () => {
  const src = read('../src/lib/posts/post-waiting.ts');
  assert.doesNotMatch(src, /traffic/);
  assert.match(src, /legacyPostWaitingView/);
});

test('feed cards keep must-stay affordances while waiting copy changed', () => {
  const card = read('../src/components/PostCard.tsx');
  for (const needle of ['readPendingItems', 'PostActions', 'PostCaption', 'PostMenu', 'MealReactions', 'Carousel', 'PhotoRail']) {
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

test('thumbs-up thanks copy has no correct-it prompt', () => {
  const thumbs = read('../src/components/ThumbsFeedback.tsx');
  assert.match(thumbs, /estimateThanksSaved/);
  assert.doesNotMatch(thumbs, /FirstRunHint/);
  const en = JSON.parse(read('../messages/en.json'));
  assert.match(en.postMenu.estimateThanksSaved, /saved/i);
  assert.doesNotMatch(en.postMenu.estimateThanksSaved, /correct/i);
});