// #1592: every loaded Overture place type has EN/JA labels; unknown types fall back safely.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {createTranslator} from 'next-intl';
import {fileURLToPath} from 'node:url';
import {venueCategoryLabel} from '../src/lib/venues/category.ts';
import types from '../src/lib/venues/venue-types.json' with {type: 'json'};
import {onError, getMessageFallback} from '../src/i18n/strict.ts';
import english from '../messages/en.json' with {type: 'json'};
import japanese from '../messages/ja.json' with {type: 'json'};

const placeTranslator = locale =>
  createTranslator({
    locale,
    messages: locale === 'ja' ? japanese.place : english.place,
    onError,
    getMessageFallback,
  });

const enMsg = english.place.categories;
const jaMsg = japanese.place.categories;

const asciiWord = /^[A-Za-z0-9 ,.'&-]+$/;

test('every approved venue type has English and Japanese names in messages', () => {
  assert.equal(types.length, 215);
  for (const type of types) {
    assert.equal(typeof enMsg[type], 'string', type);
    assert.equal(typeof jaMsg[type], 'string', type);
    assert.ok(jaMsg[type].length > 0, type);
    if (asciiWord.test(jaMsg[type]) && jaMsg[type].toLowerCase() === enMsg[type].toLowerCase()) {
      assert.fail(`Japanese label copies English for ${type}: ${jaMsg[type]}`);
    }
  }
});

test('unknown category uses place.categories.unknown with real translators', () => {
  const tEn = placeTranslator('en');
  const tJa = placeTranslator('ja');
  assert.equal(venueCategoryLabel('made_up_xyz', k => tEn(k)), 'Place to eat');
  assert.equal(venueCategoryLabel('made_up_xyz', k => tJa(k)), '飲食店');
  assert.equal(venueCategoryLabel('made_up_xyz'), 'Made Up Xyz');
});

test('food_and_drink English label is Food and drink', () => {
  const tEn = placeTranslator('en');
  assert.equal(enMsg.food_and_drink, 'Food and drink');
  assert.equal(venueCategoryLabel('food_and_drink', k => tEn(k)), 'Food and drink');
});

test('import_overture rejects a made-up type before upload', () => {
  const result = spawnSync('python3', ['scripts/venues/import_overture.py', '--check-type', 'made_up_xyz_type'], {
    encoding: 'utf8',
    cwd: fileURLToPath(new URL('..', import.meta.url)),
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr + result.stdout, /made_up_xyz_type|approved list|Unknown venue type/i);
});