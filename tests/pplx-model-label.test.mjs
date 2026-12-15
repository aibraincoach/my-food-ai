// #929: the review runner names the offered model even when the picker's aria-label is only "Model".
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PPLX_REVIEW_MODEL,sameGeminiModel} from '../tools/pplx-model.mjs';

const source=readFileSync(new URL('../tools/pplx-review.mjs',import.meta.url),'utf8');
const MODEL_BUTTON=source.match(/const MODEL_BUTTON = `(.*)`;/)[1];
const line=source.split('\n').find(l=>l.includes('const b = ${MODEL_BUTTON}'));
// Build the page script exactly as the runner's template literal does.
const script=new Function('MODEL_BUTTON','return `'+line.match(/`(.*)`\);\s*$/)[1]+'`')(new Function('return `'+MODEL_BUTTON+'`')());
function label(buttons){
 for(const b of buttons)b.getAttribute=()=>b.aria;
 const document={querySelector:selector=>selector==='button[aria-label="Model"]'?buttons.find(b=>b.aria==='Model')??null:null,querySelectorAll:()=>buttons};
 return new Function('document','return '+script)(document);
}

test('the picker is named by its aria-label, or by its visible text when the aria-label is the generic "Model"',()=>{
 assert.equal(label([{aria:'Gemini 3.8 Flash',innerText:'Gemini 3.8 Flash'}]),'Gemini 3.8 Flash');
 assert.equal(label([{aria:'Model',innerText:'Gemini 4 Hydrogen\nFast'}]),'Gemini 4 Hydrogen');
});

test('a picker that names no model is "generic", and a missing picker is empty',()=>{
 assert.equal(label([{aria:'Model',innerText:'Model'}]),'generic');
 assert.equal(label([{aria:'Model',innerText:''}]),'generic');
 assert.equal(label([]),'');
});

const picker = source.slice(source.indexOf('async function ensureModel('), source.indexOf('async function typePrompt('));
const ensureModel = new Function('evalScript', 'pointerClick', 'setTimeout', 'PPLX_REVIEW_MODEL', picker + '\nreturn ensureModel;');

test('the runner selects a named Gemini when the current picker is generic or unsupported', async () => {
 for (const [initial, expected] of [
  ['generic', PPLX_REVIEW_MODEL],
  ['Sonnet 5.5', PPLX_REVIEW_MODEL],
  ['Gemini 4 Neon', PPLX_REVIEW_MODEL],
  ['generic', undefined],
 ]) {
  let current = initial;
  const tab = {context:'fixture'};
  const run = ensureModel(async (_context, expression) => {
   if (expression.includes('const b =')) return current;
   return '';
  }, async (_context, expression) => {
   if (expression.includes('menuitemradio')) {
    if (!expected) return false;
    assert.ok(expression.includes(expected));
    current = expected;
   }
   return true;
  }, (runCallback) => runCallback(), PPLX_REVIEW_MODEL);
  const result = await run(tab);
  assert.equal(result.ok, Boolean(expected));
  assert.equal(tab.modelLabel, expected);
 }
});

// Import the comparison helper from its real module; the CLI only imports it.
// Extract only the remaining pure page parser without executing the command.
const answerParser=source.match(/^function answerModelOf\([^]*?\n\}/m);
assert.ok(answerParser,'the CLI must retain its answer-model parser');
const pure={sameGeminiModel,answerModelOf:new Function(answerParser[0]+'\nreturn answerModelOf;')()};

test('the model in the answer\'s follow-up box must agree with the request',()=>{
 const page=model=>`Answer text\nLinks\n\nAsk a follow-up\nSearch\nComputer\n${model}\n`;
 assert.equal(pure.answerModelOf(page('GPT-6.1 Sol')),'GPT-6.1 Sol');
 assert.equal(pure.sameGeminiModel(pure.answerModelOf(page('GPT-6.1 Sol')),'gemini38flash'),false,'the 2026-11-03 answers are refused');
 assert.equal(pure.sameGeminiModel(pure.answerModelOf(page('Gemini 4 Hydrogen')),'gemini4hydrogen'),true);
 assert.equal(pure.answerModelOf(page('Model')),'','a generic box names no model');
 assert.equal(pure.answerModelOf('An answer with no follow-up box'),'');
 assert.equal(pure.sameGeminiModel('Best','pplx_pro'),false,'short names cannot collide');
});
