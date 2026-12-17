// #1827 Part A: a typed entry the model calls not food is held, asked, answered,
// and held again with 0 items — the typed words are lost. The fix saves the typed
// words as one item with no nutrition and the existing model-not-food line.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {keptNotFoodRow, NOT_FOOD_DETAIL} from '../src/lib/pipeline/kept-not-food.ts';
import {parseUnavailable} from '../src/lib/fdc/unavailable.ts';

const noFood = {question: 'No food found in this photo. What did you eat?', short: 'No food found', options: ['Nothing to log', 'Just water', 'Something else']};

test('the step-1 loop ends saved: after "No food found" again, the typed words become one item with no nutrition', () => {
  const row = keptNotFoodRow(noFood, 'Ozempic 0.5 mg', 0, true);
  assert.ok(row, 'the typed words are kept, not dropped');
  assert.equal(row.name, 'Ozempic 0.5 mg');
  assert.equal(row.portion_text, null);
  assert.equal(row.portion_grams, null);
  assert.equal(row.nutrition.calories, null, 'no calories');
  assert.equal(row.nutrition.protein_g, null);
  assert.equal(row.nutrition.carbs_g, null);
  assert.equal(row.nutrition.fat_g, null);
  assert.deepEqual(row.nutrition.micronutrients, []);
  // The existing model-not-food line comes from this source_ref code.
  const reason = parseUnavailable(row.nutrition.source_ref);
  assert.equal(reason.code, 'not_food');
  assert.equal(reason.detail, NOT_FOOD_DETAIL);
  assert.match(row.nutrition.source_ref, /^unavailable:not_food:/);
});

test('multivitamin row 5: a typed entry whose answer comes back empty and with no question is saved the same way', () => {
  const row = keptNotFoodRow(null, 'multivitamin', 0, true);
  assert.ok(row, 'the typed words are saved, not left as an empty meal');
  assert.equal(row.name, 'multivitamin');
  assert.equal(row.nutrition.calories, null);
  assert.equal(parseUnavailable(row.nutrition.source_ref).code, 'not_food');
  assert.equal(keptNotFoodRow(null, 'multivitamin', 0, false), null, 'a photo entry is untouched');
  assert.equal(keptNotFoodRow(null, 'Nothing to log', 0, true), null, 'Nothing to log still discards');
});

test('the prompts tell the model that a typed entry has no photo and give the typed question in EN and JA', () => {
  for (const file of ['identify.ts', 'correct.ts']) {
    const prompt = readFileSync(new URL('../src/lib/prompts/spark/' + file, import.meta.url), 'utf8');
    assert.match(prompt, /text-only entry \(no photo\)/, file + ' names the typed entry');
    assert.ok(prompt.includes('No food found in what you typed. What did you eat?'), file + ' EN typed question');
    assert.ok(prompt.includes('入力された内容に食べ物が見つかりませんでした。何を食べましたか？'), file + ' JA typed question');
    assert.ok(prompt.includes('never mention a photo or a caption'), file + ' forbids photo/caption words');
  }
});

test('a built-in answer still discards or logs water when the entry has a typed caption; a photo entry is never converted', () => {
  // 'Nothing to log' answered on a typed entry whose caption is other words.
  assert.equal(keptNotFoodRow(noFood, 'Ozempic 0.5 mg', 0, true, 'Nothing to log'), null, 'Nothing to log discards even with a caption');
  assert.equal(keptNotFoodRow(null, 'Ozempic 0.5 mg', 0, true, 'Nothing to log'), null, 'Nothing to log discards on an empty answer too');
  assert.equal(keptNotFoodRow(noFood, 'Ozempic 0.5 mg', 0, true, 'Just water'), null, 'Just water keeps its own path even with a caption');
  // A photo entry (typedEntry false) is never converted, repeated No food found included.
  assert.equal(keptNotFoodRow(noFood, 'Some caption', 0, false), null, 'photo entry untouched on repeated No food found');
});

test('the built-in answers and every other case keep their own paths', () => {
  assert.equal(keptNotFoodRow(noFood, 'Nothing to log', 0, true), null, 'Nothing to log still discards');
  assert.equal(keptNotFoodRow(noFood, 'Just water', 0, true), null, 'Just water still logs water');
  assert.equal(keptNotFoodRow({...noFood, short: 'Clarification needed'}, 'Ozempic 0.5 mg', 0, true), null, 'a clarification is still asked');
  assert.equal(keptNotFoodRow(null, 'Ozempic 0.5 mg', 0, false), null, 'a resolved answer is untouched');
  assert.equal(keptNotFoodRow(noFood, 'Ozempic 0.5 mg', 2, true), null, 'a meal that already has items is not touched');
  assert.equal(keptNotFoodRow(noFood, '   ', 0, true), null, 'no words to keep');
  const long = keptNotFoodRow(noFood, 'x'.repeat(300), 0, true);
  assert.equal([...long.name].length, 160, 'the item name is bounded');
});

test('the correction handler applies the kept row before the second-hold question is persisted', () => {
  const source = readFileSync(new URL('../src/lib/worker/jobs/correct.ts', import.meta.url), 'utf8');
  const branch = source.indexOf("result.needs_input===null||result.needs_input.short==='No food found'");
  const persist = source.indexOf("'persist_correction_question'");
  assert.ok(branch > 0, 'handler checks for a repeated No food found');
  assert.ok(branch < persist, 'kept row is applied before the question persistence call');
  assert.match(source, /if\(items\.length===0&&rows\.length===0&&\(result\.needs_input===null\|\|result\.needs_input\.short==='No food found'\)\)/);
  assert.ok(source.includes("kept=keptNotFoodRow(result.needs_input,(captionRow?.caption??'').trim()||latest?.body,rows.length,(photoCount??0)===0,(latest?.body??'').trim())"), 'handler passes typed entry flag and the answer');
  assert.match(source, /if\(kept\)\{rows\.push\(kept as \(typeof rows\)\[number\]\);result\.needs_input=null;\}/);
});
