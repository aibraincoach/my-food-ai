import test from 'node:test';
import assert from 'node:assert/strict';
import {foodWordsMatch, sittingWindow, filterSittingQuestion} from '../src/lib/pipeline/sitting-question.ts';
const question=(options,short='Clarification needed')=>({question:'Did you eat the fries?',short,options});
test('foods match full names with conservative English plural forms',()=>{
 for(const [food,other] of [['cookie','cookies'],['apple','apples'],['peach','peaches'],
  ['berry','berries'],['tomato','tomatoes'],['Fries','fries'],['red apple','red apples']]){
  assert.equal(foodWordsMatch(food,other),true,`${food} / ${other}`);
  assert.equal(foodWordsMatch(other,food),true,`${other} / ${food}`);
 }
 for(const [food,other] of [['rice','ric'],['rice','licorice'],['pea','pear'],['bus','bu'],['glass','glas'],
  ['hummus','hummu'],['fries','French fries'],['milk','coconut milk'],['rice','rice cake'],['','fries']]){
  assert.equal(foodWordsMatch(food,other),false,`${food} / ${other}`);
 }
});
test('sitting window includes exactly45minutes either side; no location',()=>{
 assert.deepEqual(sittingWindow('2026-12-02T12:00:00Z'),{from:'2026-12-02T11:15:00.000Z',to:'2026-12-02T12:45:00.000Z'});
 assert.equal(sittingWindow('invalid'),null);
});
test('only known extra food options clear a clarification; named foods stay untouched',()=>{
 const named=['burger'];assert.equal(filterSittingQuestion(question(['burger','fries']),named,['Fries']),null);assert.deepEqual(named,['burger']);
 for(const options of [['burger','milkshake'],['burger','fries','milkshake'],[],['burger']]){const q=question(options);assert.equal(filterSittingQuestion(q,named,['French fries']),q);}
 const none=question(['fries'],'No food found');assert.equal(filterSittingQuestion(none,named,['French fries']),none);
 assert.equal(filterSittingQuestion(null,named,['French fries']),null);
});


test('named-food comparison does not treat a compound name as the same food',()=>{
 const q=question(['milk','fries']);
 assert.equal(filterSittingQuestion(q,['coconut milk'],['fries']),q);
});
