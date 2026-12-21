import test from 'node:test';
import assert from 'node:assert/strict';
import {PRIOR} from '../src/lib/pipeline/prior.ts';

test('place rule radius matches PRIOR.placeMetres for SQL same_place', () => {
  assert.equal(PRIOR.placeMetres, 150);
});