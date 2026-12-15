import test from 'node:test';import assert from 'node:assert/strict';
import {sameGeminiModel} from '../tools/pplx-model.mjs';
test('the actual Gemini 4 Hydrogen picker and answer label agree with gemini4hydrogen in both directions',()=>{
 assert.equal(sameGeminiModel('Gemini 4 Hydrogen','gemini4hydrogen'),true);
 assert.equal(sameGeminiModel('gemini4hydrogen','Gemini 4 Hydrogen'),true);
});
test('a different Gemini model cannot certify a Hydrogen response',()=>{
 for(const label of ['Gemini 5 Neon','Gemini 4 Neon','Hydrogen','Gemini 4 Hydrogen Pro']){
  assert.equal(sameGeminiModel(label,'gemini4hydrogen'),false,label);assert.equal(sameGeminiModel('gemini4hydrogen',label),false,label);
 }
});
test('GPT cannot be mistaken for the selected or answering Gemini model',()=>{
 assert.equal(sameGeminiModel('GPT-5.1','gemini4hydrogen'),false);assert.equal(sameGeminiModel('Gemini 4 Hydrogen','gpt51'),false);
});
test('missing model proof and short-slug collisions remain failures',()=>{
 for(const [selected,request]of [['','gemini4hydrogen'],['Gemini 4 Hydrogen',''],[null,'gemini4hydrogen'],['Best','pplx_pro'],['pro','pplx_pro']])assert.equal(sameGeminiModel(selected,request),false);
});
test('even matching non-Gemini labels are refused',()=>{
 for (const [picker, request] of [['GPT-5.1','gpt51'],['Sonnet 5.5','sonnet55'],['Gemini 3.8 Flash','gemini38flash']]) {
  assert.equal(sameGeminiModel(picker,request),false);
 }
});
test('the exact Hydrogen alias rejects longer request slugs in either direction',()=>{
 for(const slug of ['gemini4hydrogenpro','gemini4hydrogenlite','futuregemini4hydrogen','gemini4hydrogen-v2']){
  for(const label of ['Gemini 4 Hydrogen','gemini4hydrogen']){
   assert.equal(sameGeminiModel(label,slug),false,`${label} / ${slug}`);
   assert.equal(sameGeminiModel(slug,label),false,`${slug} / ${label}`);
  }
 }
});
