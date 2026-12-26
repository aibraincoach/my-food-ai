import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildEstimateFeedbackRequest } from '../src/lib/reports/estimate-feedback.ts';

test('thumbs-down stays on the card and opens the estimate sheet', () => {
  const thumbs = readFileSync(new URL('../src/components/ThumbsFeedback.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(thumbs, /openPost\(/);
  assert.match(thumbs, /EstimateFeedbackSheet/);
  assert.match(thumbs, /setSheetOpen\(true\)/);
  assert.doesNotMatch(thumbs, /FirstRunHint hint="thumbs"/);
  assert.match(thumbs, /estimateRightQuestion/);
});

test('estimate feedback send builds one down report with reasons', () => {
  const body = buildEstimateFeedbackRequest(
    '11111111-1111-4111-8111-111111111111',
    { modelCommentId: '22222222-2222-4222-8222-222222222222', fingerprint: 'a'.repeat(32) },
    { reasons: ['too_slow', 'confusing'], note: 'Slow UI' },
  );
  assert.equal(body.kind, 'down');
  assert.equal(body.targetItemId, null);
  assert.deepEqual(body.reasons, ['too_slow', 'confusing']);
  assert.equal(body.reason, 'too_slow');
});

test('estimate sheet reuses request id on failed retry', () => {
  const sheet = readFileSync(new URL('../src/components/EstimateFeedbackSheet.tsx', import.meta.url), 'utf8');
  assert.match(sheet, /requestId\.current = crypto\.randomUUID\(\)/);
  assert.match(sheet, /lastAttempt\.current !== attempt/);
  assert.match(sheet, /phase !== 'form' && phase !== 'failed'/);
});

test('estimate feedback row mounts under the numbers on the feed card and the meal page', () => {
  for (const file of ['PostCard.tsx', 'OutlineOverlay.tsx']) {
    const src = readFileSync(new URL(`../src/components/${file}`, import.meta.url), 'utf8');
    assert.match(src, /<EstimateFeedbackRow/);
    assert.doesNotMatch(src, /<ThumbsFeedback/);
  }
  // The opening frame has no numbers yet, so it asks nothing.
  assert.doesNotMatch(readFileSync(new URL('../src/components/PostOpenFrame.tsx', import.meta.url), 'utf8'), /<EstimateFeedbackRow|<ThumbsFeedback/);
  const actions = readFileSync(new URL('../src/components/PostActions.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(actions, /<ThumbsFeedback/);
});

test('meal page still exposes Report a wrong number for #1926', () => {
  const overlay = readFileSync(new URL('../src/components/OutlineOverlay.tsx', import.meta.url), 'utf8');
  assert.match(overlay, /ReportWrongNumber/);
  assert.match(overlay, /canReport/);
});

test('thumbs-up path shows saved thanks and does not open the estimate sheet', () => {
  const thumbs = readFileSync(new URL('../src/components/ThumbsFeedback.tsx', import.meta.url), 'utf8');
  assert.match(thumbs, /if\(value==='up'\)setThanks\(true\)/);
  assert.match(thumbs, /if\(value==='down'\)setSheetOpen\(true\)/);
  assert.match(thumbs, /thanks&&verdict==='up'/);
});

test('failed estimate send keeps form phase and request id for retry', () => {
  const sheet = readFileSync(new URL('../src/components/EstimateFeedbackSheet.tsx', import.meta.url), 'utf8');
  assert.match(sheet, /phase !== 'form' && phase !== 'failed'/);
  assert.match(sheet, /setPhase\('failed'\)/);
  assert.match(sheet, /requestId\.current = crypto\.randomUUID\(\)/);
});