import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

test('ready owner post detail loads meal_place RPC and renders MealPlaceSection', () => {
  const source = readFileSync('src/components/PostDetail.tsx', 'utf8');
  assert.match(source, /meal_place/);
  assert.match(source, /MealPlaceSection/);
  assert.match(source, /owner&&detail\.post\.status==='ready'/);
  assert.match(source, /has_location/);
});

test('meal place UI has no rename sheet until round 107 design', () => {
  const section = readFileSync('src/components/places/MealPlaceSection.tsx', 'utf8');
  assert.doesNotMatch(section, /RenamePlace|renamePlace|\/api\/places\/.*rename/);
});