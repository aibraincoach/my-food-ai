import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';

test('grouped meal delete sheet copy (EN/JA)', () => {
  const en = JSON.parse(readFileSync(new URL('../messages/en.json', import.meta.url), 'utf8')).postMenu;
  const ja = JSON.parse(readFileSync(new URL('../messages/ja.json', import.meta.url), 'utf8')).postMenu;
  assert.equal(en.deleteTitleGrouped, 'Delete this meal?');
  assert.equal(en.deleteDescriptionGrouped, 'All {count} photos will be deleted.');
  assert.equal(ja.deleteTitleGrouped.replaceAll('\u200b', ''), 'この食事を削除しますか？');
  assert.match(ja.deleteDescriptionGrouped, /{count}/);
});