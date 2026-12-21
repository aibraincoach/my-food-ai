import test from 'node:test';
import assert from 'node:assert/strict';
import {reportedMacroLine, reportedNutrition} from '../src/lib/reports/snapshot-display.ts';

const itemId = '33333333-3333-4333-8333-333333333333';
const snapshot = {
  total: {calories: 300, protein_g: 10, carbs_g: 40, fat_g: 8},
  items: [{id: itemId, name: 'Rice bowl', calories: 120, protein_g: 3, carbs_g: 22, fat_g: 2}],
};

test('reportedNutrition shows protein, carbs and fat for a single reported food, not only kcal', () => {
  const nutrition = reportedNutrition(snapshot, itemId);
  assert.equal(nutrition.calories, 120);
  assert.equal(nutrition.protein_g, 3);
  assert.equal(nutrition.carbs_g, 22);
  assert.equal(nutrition.fat_g, 2);
  assert.match(reportedMacroLine(nutrition), /120 kcal/);
  assert.match(reportedMacroLine(nutrition), /3 g protein/);
  assert.match(reportedMacroLine(nutrition), /22 g carbs/);
  assert.match(reportedMacroLine(nutrition), /2 g fat/);
});