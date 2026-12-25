// #1592: every loaded Overture place type has EN/JA labels; unknown types fall back safely.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {venueCategoryLabel} from '../src/lib/venues/category.ts';
import labels from '../src/lib/venues/venue-type-labels.json' with {type: 'json'};

const tsvPath = new URL('../state/plan/VENUE-TYPES-JP-MY-20261225.tsv', import.meta.url);
const lines = readFileSync(tsvPath, 'utf8').trim().split('\n');
const header = lines[0].split('\t');
assert.deepEqual(header.slice(0, 4), ['type', 'places', 'has_label', 'en']);
const rows = lines.slice(1).map(line => {
  const parts = line.split('\t');
  return {type: parts[0], en: parts[3], ja: parts[4]};
});

const enMsg = JSON.parse(readFileSync(new URL('../messages/en.json', import.meta.url), 'utf8')).place.categories;
const jaMsg = JSON.parse(readFileSync(new URL('../messages/ja.json', import.meta.url), 'utf8')).place.categories;

const asciiWord = /^[A-Za-z0-9 ,.'&-]+$/;

test('venue type registry matches the plan TSV and messages', () => {
  assert.equal(rows.length, 215);
  for (const row of rows) {
    assert.equal(labels[row.type]?.en, row.en, row.type);
    assert.equal(labels[row.type]?.ja, row.ja, row.type);
    assert.equal(enMsg[row.type], row.en, row.type);
    assert.equal(jaMsg[row.type], row.ja, row.type);
    assert.ok(row.ja.length > 0, row.type);
    if (asciiWord.test(row.ja) && row.ja.toLowerCase() === row.en.toLowerCase()) {
      assert.fail(`Japanese label copies English for ${row.type}: ${row.ja}`);
    }
  }
});

test('unknown category uses 飲食店 for Japanese UI and title case in English', () => {
  assert.equal(venueCategoryLabel('made_up_xyz', () => {
    throw new Error('missing');
  }), '飲食店');
  assert.equal(venueCategoryLabel('made_up_xyz'), 'Made Up Xyz');
});

test('food_and_drink English label is Food and drink', () => {
  assert.equal(labels.food_and_drink.en, 'Food and drink');
  assert.equal(venueCategoryLabel('food_and_drink'), 'Food and drink');
});

test('import_overture rejects a made-up type before upload', () => {
  const result = spawnSync('python3', ['scripts/venues/import_overture.py', '--check-type', 'made_up_xyz_type'], {
    encoding: 'utf8',
    cwd: new URL('..', import.meta.url).pathname,
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr + result.stdout, /made_up_xyz_type|approved list|Unknown venue type/i);
});