import assert from 'node:assert/strict';
import test from 'node:test';
import { readNeedsInput } from '../src/lib/pipeline/needs-input.ts';

test('stored clarification comments cannot bypass the model wording guard', () => {
  assert.deepEqual(readNeedsInput({question:'You should eat more vegetables?',short:'Clarification needed',options:['Rice','Try to eat less']}),
    {question:'What did you eat?',short:'Clarification needed',options:['Rice'],questionFallback:true});
  assert.equal(readNeedsInput({question:'Was this rice or pasta?',short:'Clarification needed',options:['Rice','Pasta']}).question,'Was this rice or pasta?');
});

test('Japanese wording rules apply to each model clarification field independently', () => {
  assert.deepEqual(readNeedsInput({
    question:'野菜を食べた方がいいです。',
    short:'Clarification needed',
    options:['水を飲んでください。','Try to eat less','ごはん'],
  }), {question:'What did you eat?',short:'Clarification needed',options:['ごはん'],questionFallback:true});

  assert.deepEqual(readNeedsInput({
    question:'ごはんと麺のどちらですか？',
    short:'Clarification needed',
    options:['麺','ｱﾄﾞﾊﾞｲｽ','goalは2000 kcal'],
  }), {question:'ごはんと麺のどちらですか？',short:'Clarification needed',options:['麺']});
});

test('a persisted fallback stays distinct from the same words authored by the model', () => {
  const words = {question:'What did you eat?',short:'Clarification needed',options:[]};
  assert.deepEqual(readNeedsInput(words), words);
  const fallback = readNeedsInput({...words, question:'ｱﾄﾞﾊﾞｲｽ', options:['水を飲んでください。']});
  assert.deepEqual(fallback, {...words, questionFallback:true});
  assert.deepEqual(readNeedsInput(JSON.parse(JSON.stringify(fallback))), fallback);
});
