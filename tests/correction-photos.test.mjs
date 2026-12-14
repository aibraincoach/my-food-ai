import assert from 'node:assert/strict';
import test from 'node:test';
import {chooseCorrectionPhotos, namedPhotoNumbers} from '../src/lib/worker/correction-photos.ts';

const meal = n => Array.from({length: n}, (_, i) => ({id: 'p' + (i + 1), position: i, eligible: true}));
const ids = rows => rows.map(row => row.id);

test('a 24-photo meal: "photo 20 was cheesecake" sends photo 20 first, then fills in meal order', () => {
  assert.deepEqual(ids(chooseCorrectionPhotos(meal(24), ['photo 20 was cheesecake'], 8)), ['p20', 'p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7']);
});

test('Japanese photo numbers are read too', () => {
  assert.deepEqual(ids(chooseCorrectionPhotos(meal(24), ['20枚目はチーズケーキでした', '写真 13 はスープ'], 8)).slice(0, 2), ['p20', 'p13']);
});

test('no named photo sends photos 1-8, and an added-photo replay keeps its 7-photo bound', () => {
  assert.deepEqual(ids(chooseCorrectionPhotos(meal(24), ['the rice was brown rice'], 8)), ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8']);
  assert.equal(chooseCorrectionPhotos(meal(24), ['photo 20'], 7).length, 7);
});

test('numbers count the carousel as the person sees it; ineligible photos are never sent', () => {
  const rows = meal(24); rows[19].eligible = false; rows[0].eligible = false;
  const chosen = ids(chooseCorrectionPhotos(rows, ['photo 20 and photo 21'], 8));
  assert.equal(chosen[0], 'p21');
  assert.ok(!chosen.includes('p20') && !chosen.includes('p1'));
  assert.deepEqual(namedPhotoNumbers(['photo 0', 'photo 999', 'Photo #3', 'the 4th photo', '5枚目']), [3, 4, 5]);
});

test('a Japanese number longer than three digits names no photo, not its first three digits', () => {
  assert.deepEqual(namedPhotoNumbers(['写真1000は違う', '1000枚目']), []);
  assert.deepEqual(namedPhotoNumbers(['写真12', '3枚目']), [12, 3]);
});
