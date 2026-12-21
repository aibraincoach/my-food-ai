import test from 'node:test';
import assert from 'node:assert/strict';
import {reportedNutrition} from '../src/lib/reports/snapshot-display.ts';

test('reportedNutrition with null target returns the meal total kcal for the admin open view', () => {
  const snapshot = {
    total: {calories: 496, protein_g: 10, carbs_g: 40, fat_g: 8},
    items: [{id: '33333333-3333-4333-8333-333333333333', name: 'Rice bowl', calories: 120, protein_g: 3, carbs_g: 22, fat_g: 2}],
  };
  assert.equal(reportedNutrition(snapshot, null).calories, 496);
});