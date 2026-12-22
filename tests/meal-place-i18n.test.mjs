import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const en = JSON.parse(readFileSync(new URL('../messages/en.json', import.meta.url), 'utf8')).place;
const ja = JSON.parse(readFileSync(new URL('../messages/ja.json', import.meta.url), 'utf8')).place;

const REQUIRED = [
  'sectionLabel', 'placeLabel', 'change', 'addPlace', 'noPlaceSaved', 'eatenHere', 'onlyYouSee',
  'removePlace', 'renamePlace', 'choosePlace', 'couldNotChange', 'tryAgain', 'moving', 'noSavedPlaces', 'current', 'mealCount',
  'findingLocation', 'whereIAmNow', 'nameThisPlace', 'nameTooLong', 'notNow', 'save',
  'removeTitle', 'removeBody', 'cancel', 'suggest_Home', 'suggest_Work', 'suggest_Café',
];

test('place namespace EN/JA keys match for Round 56–78 copy', () => {
  for (const key of REQUIRED) {
    assert.ok(typeof en[key] === 'string' && en[key].length > 0, 'en.' + key);
    assert.ok(typeof ja[key] === 'string' && ja[key].length > 0, 'ja.' + key);
  }
});