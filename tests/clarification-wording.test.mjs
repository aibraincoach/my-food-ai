import assert from 'node:assert/strict';
import test from 'node:test';
import { isRetriable } from '../src/lib/worker/errors.ts';
import { readNeedsInput } from '../src/lib/pipeline/needs-input.ts';

test('stored clarification comments cannot bypass the model wording guard', () => {
  assert.deepEqual(readNeedsInput({question:'You should eat more vegetables?',short:'Clarification needed',options:['Rice','Try to eat less']}),
    {question:'What did you eat?',short:'Clarification needed',options:['Rice']});
  assert.equal(readNeedsInput({question:'Was this rice or pasta?',short:'Clarification needed',options:['Rice','Pasta']}).question,'Was this rice or pasta?');
});

test('a badly formed question is asked again instead of failing the meal', () => {
  const good = {question:'Rice or pasta?',short:'Clarification needed',options:['Rice','Pasta']};
  for (const bad of [{...good,options:['Rice','']},{...good,options:['a','b','c','d']},{...good,question:'x'.repeat(1001)},'text'])
    assert.throws(() => readNeedsInput(bad), error => isRetriable(error));
});
