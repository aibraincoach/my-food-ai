import test from 'node:test';
import assert from 'node:assert/strict';
import { downReasonLabel } from '../src/lib/admin/report-present.ts';

test('admin reports list uses the five estimate reason names from postMenu', () => {
  assert.equal(downReasonLabel('too_slow'), 'Too slow');
  assert.equal(downReasonLabel('wrong_food'), 'Wrong food');
  assert.equal(downReasonLabel('wrong_numbers'), 'Wrong amount or numbers');
  assert.equal(downReasonLabel('confusing'), 'Hard to use or confusing');
  assert.equal(downReasonLabel('other'), 'Something else');
  assert.equal(downReasonLabel('unknown_key'), 'Other reason');
});