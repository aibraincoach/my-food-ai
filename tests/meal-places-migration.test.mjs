import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const sql = readFileSync(new URL('../supabase/migrations/0197_meal_places.sql', import.meta.url), 'utf8');

test('0197 same_place uses the 150 m PLAN-1592 radius', () => {
  assert.match(sql, /create function public\.same_place[\s\S]*<= 150/);
});

test('0197 admin-facing SQL does not join owner_places for unrelated reads', () => {
  assert.doesNotMatch(sql, /admin_read_reports|admin_read_report/);
});

test('meal report admin RPCs do not select named place fields', () => {
  const reports = readFileSync(new URL('../supabase/migrations/0194_meal_report_opened.sql', import.meta.url), 'utf8');
  assert.doesNotMatch(reports, /owner_places|meal_place|my_places/);
  assert.doesNotMatch(reports, /place_id/);
});