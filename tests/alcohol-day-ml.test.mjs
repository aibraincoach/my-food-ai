import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createTranslator} from 'next-intl';
import {intakeDaySummary} from '../src/lib/intake/day-summary.ts';

// #1768: a drink's served volume counts in the drinks sheet's day line whatever the drink is; an unknown volume is said, never 0 ml.
// The line says 'from drinks' because the water figures keep excluding alcohol (#457), so 400 ml here can sit beside 250 ml of water.
// Only existing words are used: card.fromDrinks and search.volumeUnavailable.
const wine = (ml, alcoholG = 16) => ({kind: 'alcohol', ml, amount: alcoholG, alcoholG, caffeineMg: 0});
const water = ml => ({kind: 'water', ml, amount: ml});
const line = (locale, summary) => createTranslator({locale, namespace: 'postMenu', messages: JSON.parse(fs.readFileSync(`messages/${locale}.json`, 'utf8'))})('drinkTodaySummary', {
  ml: String(summary.ml), mlState: summary.mlState, caffeine: String(summary.caffeine), caffeineState: summary.caffeineUnknown ? 'unknown' : 'known',
  alcohol: String(summary.alcohol), alcoholState: summary.alcoholKnown ? 'present' : 'other', unavailableState: summary.alcoholUnavailable ? 'yes' : 'other'});

test('a label-photo wine (150 ml) and a 250 ml water make 400 ml, with alcohol grams and caffeine unchanged', () => {
  const summary = intakeDaySummary([wine(150), water(250), {kind: 'caffeine', ml: 240, amount: 95}]);
  assert.equal(summary.ml, 640);
  assert.equal(summary.mlState, 'known');
  assert.equal(summary.alcohol, 16);
  assert.equal(summary.caffeine, 95);
  assert.equal(intakeDaySummary([wine(150), water(250)]).ml, 400);
  assert.equal(line('en', intakeDaySummary([wine(150), water(250)])), 'Today: 400 ml from drinks · 0 mg caffeine · 16 g alcohol');
  assert.equal(line('ja', intakeDaySummary([wine(150), water(250)])), '今日：飲み物から 400 ml · カフェイン 0 mg · アルコール 16 g');
});

test('a wine with unknown volume marks the day incomplete, never 0 ml', () => {
  const alone = intakeDaySummary([wine(null)]);
  assert.equal(alone.mlState, 'unknown');
  assert.equal(line('en', alone), 'Today: volume unavailable · 0 mg caffeine · 16 g alcohol');
  assert.equal(line('ja', alone), '今日：容量は不明 · カフェイン 0 mg · アルコール 16 g');
  const mixed = intakeDaySummary([wine(null), water(250)]);
  assert.equal(mixed.mlState, 'partial');
  assert.equal(mixed.ml, 250);
  assert.equal(line('en', mixed), 'Today: 250 ml from drinks · volume unavailable · 0 mg caffeine · 16 g alcohol');
  assert.equal(line('ja', mixed), '今日：飲み物から 250 ml · 容量は不明 · カフェイン 0 mg · アルコール 16 g');
});

test('a coffee with unknown volume reads volume unavailable too, while its caffeine still counts (planner 02:56Z)', () => {
  const coffee = {kind: 'caffeine', ml: null, amount: 95};
  const alone = intakeDaySummary([coffee]);
  assert.equal(alone.mlState, 'unknown');
  assert.equal(alone.caffeine, 95);
  assert.equal(line('en', alone), 'Today: volume unavailable · 95 mg caffeine');
  assert.equal(line('ja', alone), '今日：容量は不明 · カフェイン 95 mg');
  assert.equal(intakeDaySummary([coffee, water(250)]).mlState, 'partial');
  assert.equal(intakeDaySummary([{kind: 'water', ml: null, amount: 250}]).ml, 250, 'water without ml keeps its amount, which is its ml');
});

test('a row with no usable volume is unknown, never NaN or a silent 0', () => {
  for (const row of [{kind: 'water', ml: null, amount: null}, {kind: 'water', ml: 'abc', amount: 250}, {kind: 'alcohol', ml: -5, amount: 14}, {kind: 'caffeine', ml: Infinity, amount: 80}]) {
    const summary = intakeDaySummary([row, water(250)]);
    assert.equal(summary.ml, 250, JSON.stringify(row));
    assert.equal(summary.mlState, 'partial', JSON.stringify(row));
  }
});

test('the drinks sheet reads the day line from the shared summary, with no second copy of the rule', () => {
  const sheet = fs.readFileSync('src/components/IntakeSheet.tsx', 'utf8');
  assert.match(sheet, /intakeDaySummary\(rows\)/);
  assert.match(sheet, /mlState/);
  assert.doesNotMatch(sheet, /kind\s*===?\s*['"]alcohol['"]\s*\?\s*0/);
});

test('the day line reuses existing words only', () => {
  for (const locale of ['en', 'ja']) {
    const messages = JSON.parse(fs.readFileSync(`messages/${locale}.json`, 'utf8'));
    assert.ok(messages.postMenu.drinkTodaySummary.includes(messages.card.fromDrinks));
    assert.ok(messages.postMenu.drinkTodaySummary.includes(messages.search.volumeUnavailable));
  }
});
