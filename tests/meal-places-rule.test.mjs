import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const sql = readFileSync(new URL('../supabase/migrations/0196_meal_places.sql', import.meta.url), 'utf8');
const prior = readFileSync(new URL('../src/lib/pipeline/prior.ts', import.meta.url), 'utf8');

test('place rule radius in SQL same_place equals PRIOR.placeMetres', () => {
  const sqlMetres = sql.match(/create function public\.same_place[\s\S]*?<=\s*(\d+)/);
  assert.ok(sqlMetres, 'same_place function with metre cap');
  const appMetres = prior.match(/placeMetres:\s*(\d+)/);
  assert.ok(appMetres, 'PRIOR.placeMetres in prior.ts');
  assert.equal(Number(sqlMetres[1]), Number(appMetres[1]));
});