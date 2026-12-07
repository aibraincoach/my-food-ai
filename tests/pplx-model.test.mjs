import test from 'node:test';import assert from 'node:assert/strict';
import {sameModel} from '../tools/pplx-model.mjs';
test('the actual Gemini 4 Neon picker and answer label agree with geminineon in both directions',()=>{
 assert.equal(sameModel('Gemini 4 Neon','geminineon'),true);
 assert.equal(sameModel('geminineon','Gemini 4 Neon'),true);
});
test('a different Gemini model or Hydrogen cannot certify a Neon response',()=>{
 for(const label of ['Gemini 5 Neon','Gemini 4 Hydrogen','Hydrogen','Gemini 4 Neon Pro']){
  assert.equal(sameModel(label,'geminineon'),false,label);assert.equal(sameModel('geminineon',label),false,label);
 }
});
test('GPT cannot be mistaken for the selected or answering Gemini model',()=>{
 assert.equal(sameModel('GPT-5.1','geminineon'),false);assert.equal(sameModel('Gemini 4 Neon','gpt51'),false);
});
test('missing model proof and short-slug collisions remain failures',()=>{
 for(const [selected,request]of [['','geminineon'],['Gemini 4 Neon',''],[null,'geminineon'],['Best','pplx_pro'],['pro','pplx_pro']])assert.equal(sameModel(selected,request),false);
});
test('existing model labels keep normalization and long-slug matching behavior',()=>{
 assert.equal(sameModel('GPT-5.1','gpt51'),true);assert.equal(sameModel('Claude Sonnet 4.5','claudesonnet45'),true);assert.equal(sameModel('Google Gemini 2.5 Pro','gemini25pro'),true);
});
test('the exact Neon alias rejects longer request slugs in either direction',()=>{
 for(const slug of ['geminineonpro','geminineonlite','futuregeminineon','geminineon-v2']){
  for(const label of ['Gemini 4 Neon','geminineon']){
   assert.equal(sameModel(label,slug),false,`${label} / ${slug}`);
   assert.equal(sameModel(slug,label),false,`${slug} / ${label}`);
  }
 }
});
