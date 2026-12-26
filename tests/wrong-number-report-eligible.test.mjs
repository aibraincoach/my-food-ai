import test from 'node:test';
import assert from 'node:assert/strict';
import {wrongNumberReportEligible, wrongNumberReportPending} from '../src/lib/reports/wrong-number-eligible.ts';

test('wrong-number report needs a ready meal and a model analysis comment', () => {
  assert.equal(wrongNumberReportEligible('ready', '22222222-2222-4222-8222-222222222222'), true);
  for (const status of ['queued', 'processing', 'failed', 'needs_input']) {
    assert.equal(wrongNumberReportEligible(status, '22222222-2222-4222-8222-222222222222'), false);
  }
  assert.equal(wrongNumberReportEligible('ready', null), false);
  assert.equal(wrongNumberReportEligible('ready', ''), false);
});

test('?report=1 stays during owner re-analysis', () => {
  assert.equal(wrongNumberReportPending(true, false, 'queued'), true);
  assert.equal(wrongNumberReportPending(true, false, 'processing'), true);
  assert.equal(wrongNumberReportPending(true, false, 'ready'), false);
  assert.equal(wrongNumberReportPending(false, false, 'queued'), false);
  assert.equal(wrongNumberReportPending(true, true, 'queued'), false);
});