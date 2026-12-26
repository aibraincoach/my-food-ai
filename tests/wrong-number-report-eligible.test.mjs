import test from 'node:test';
import assert from 'node:assert/strict';
import {wrongNumberReportEligible, wrongNumberReportPending} from '../src/lib/reports/wrong-number-eligible.ts';

test('wrong-number report link: finished meal only', () => {
  assert.equal(wrongNumberReportEligible('ready'), true);
  for (const status of ['queued', 'processing', 'failed', 'needs_input']) {
    assert.equal(wrongNumberReportEligible(status), false);
  }
});

test('?report=1 stays during owner re-analysis', () => {
  assert.equal(wrongNumberReportPending(true, false, 'queued'), true);
  assert.equal(wrongNumberReportPending(true, false, 'processing'), true);
  assert.equal(wrongNumberReportPending(true, false, 'ready'), false);
  assert.equal(wrongNumberReportPending(false, false, 'queued'), false);
  assert.equal(wrongNumberReportPending(true, true, 'queued'), false);
});