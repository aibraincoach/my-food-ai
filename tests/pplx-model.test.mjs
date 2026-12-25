import test from 'node:test';import assert from 'node:assert/strict';
import {pplxReceiptAuthorTrusted,sameGeminiModel} from '../tools/pplx-model.mjs';
test('the actual Gemini 4 Neon picker and answer label agree with geminineon in both directions',()=>{
 assert.equal(sameGeminiModel('Gemini 4 Neon','geminineon'),true);
 assert.equal(sameGeminiModel('geminineon','Gemini 4 Neon'),true);
});
test('a different Gemini model cannot certify a Neon response',()=>{
 for(const label of ['Gemini 5 Neon','Gemini 4 Hydrogen','Hydrogen','Gemini 4 Neon Pro']){
  assert.equal(sameGeminiModel(label,'geminineon'),false,label);assert.equal(sameGeminiModel('geminineon',label),false,label);
 }
});
test('GPT cannot be mistaken for the selected or answering Gemini model',()=>{
 assert.equal(sameGeminiModel('GPT-5.1','geminineon'),false);assert.equal(sameGeminiModel('Gemini 4 Neon','gpt51'),false);
});
test('missing model proof and short-slug collisions remain failures',()=>{
 for(const [selected,request]of [['','geminineon'],['Gemini 4 Neon',''],[null,'geminineon'],['Best','pplx_pro'],['pro','pplx_pro']])assert.equal(sameGeminiModel(selected,request),false);
});
test('even matching non-Gemini labels are refused',()=>{
 for (const [picker, request] of [['GPT-5.1','gpt51'],['Sonnet 5.5','sonnet55'],['Gemini 3.8 Flash','gemini38flash']]) {
  assert.equal(sameGeminiModel(picker,request),false);
 }
});
test('only configured GitHub logins can certify a reusable receipt',()=>{
 assert.equal(pplxReceiptAuthorTrusted('aibraincoach'),true);
 assert.equal(pplxReceiptAuthorTrusted('random-contributor'),false);
 assert.equal(pplxReceiptAuthorTrusted(''),false);
});
test('the exact Neon alias rejects longer request slugs in either direction',()=>{
 for(const slug of ['geminineonpro','geminineonlite','futuregeminineon','geminineon-v2']){
  for(const label of ['Gemini 4 Neon','geminineon']){
   assert.equal(sameGeminiModel(label,slug),false,`${label} / ${slug}`);
   assert.equal(sameGeminiModel(slug,label),false,`${slug} / ${label}`);
  }
 }
});
