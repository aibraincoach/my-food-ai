import test from 'node:test';
import assert from 'node:assert/strict';
import {PLACE_NAME_MAX, placeNameLength, placeNameTooLong, trimPlaceName} from '../src/lib/places/types.ts';

test('place names trim and count Unicode code points for the 40-character cap', () => {
  assert.equal(trimPlaceName('  Home  '), 'Home');
  assert.equal(placeNameLength('café'), 4);
  assert.equal(placeNameLength(repeat('寿', 40)), 40);
  assert.equal(placeNameTooLong(repeat('寿', 41)), true);
  assert.equal(placeNameTooLong(repeat('寿', PLACE_NAME_MAX)), false);
});

function repeat(char, count) {
  return char.repeat(count);
}