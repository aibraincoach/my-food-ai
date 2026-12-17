import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {shownQuestion} from '../src/lib/social/no-food-question.ts';

// #1827: for a typed entry (no photo) held on "No food found" the app writes the
// question itself, in the app's language; the model's stored wording is not shown.
const messages = locale => JSON.parse(readFileSync(new URL(`../messages/${locale}.json`, import.meta.url), 'utf8'));
const model = {short: 'No food found', question: 'No food found in this photo. What did you eat?', options: []};

for (const [locale, expected] of [['en', 'No food found in what you typed. What did you eat?'], ['ja', '入力された内容に食べ物が見つかりませんでした。何を食べましたか？']]) {
  test(`${locale}: a typed "No food found" entry shows the app-written sentence, even when the stored question says "in this photo"`, () => {
    assert.equal(shownQuestion(model, null, messages(locale).feed.noFoodTypedQuestion), expected);
    assert.equal(messages(locale).feed.noFoodTypedQuestion, expected);
    assert.equal(messages(locale).postMenu.noFoodTypedQuestion, expected);
  });
  test(`${locale}: photo entries and clarifications keep the model's own question`, () => {
    assert.equal(shownQuestion(model, '/api/media/feed/x/y/z/96.webp', 'typed'), model.question);
    assert.equal(shownQuestion({...model, short: 'Clarification needed'}, null, 'typed'), model.question);
  });
}

test('the Home strip and the question sheet both show the app-written sentence for a typed entry', () => {
  const strip = readFileSync(new URL('../src/components/NeedsInputStrip.tsx', import.meta.url), 'utf8');
  const sheet = readFileSync(new URL('../src/components/NeedsInputSheet.tsx', import.meta.url), 'utf8');
  assert.ok(strip.includes(`shownQuestion(post.needs_input,post.photoUrl,t('noFoodTypedQuestion'))`), 'strip uses the app-written sentence');
  assert.ok(strip.includes(`post.needs_input.short==="No food found"&&post.photoUrl?t('captionToLog')`), 'photo entries keep the caption line');
  assert.ok(sheet.includes(`shownQuestion(post.needs_input,post.photoUrl,t('noFoodTypedQuestion'))`), 'sheet uses the app-written sentence');
});

test('the typed-entry wording lines are gone from both model prompts', () => {
  for (const file of ['identify.ts', 'correct.ts']) {
    const prompt = readFileSync(new URL('../src/lib/prompts/spark/' + file, import.meta.url), 'utf8');
    assert.ok(!prompt.includes('text-only entry (no photo)'), file + ' no longer carries the typed-entry sentence');
  }
});
