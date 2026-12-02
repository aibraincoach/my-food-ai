import test from 'node:test';
import assert from 'node:assert/strict';
import {foodWordsMatch, sittingWindow, filterSittingQuestion} from '../src/lib/pipeline/sitting-question.ts';
const question=(options,short='Clarification needed')=>({question:'Did you eat the fries?',short,options});
test('foods match whole words with plural suffixes, never partial strings',()=>{
 for(const [food,other] of [['fries','French fries'],['wings','chicken wings'],['burger','Whopper burger']])assert.equal(foodWordsMatch(food,other),true);
 for(const [food,other] of [['rice','licorice'],['fries','fried rice'],['','fries'],['fries','']])assert.equal(foodWordsMatch(food,other),false);
});
test('sitting window includes exactly45minutes either side; no location',()=>{
 assert.deepEqual(sittingWindow('2026-12-02T12:00:00Z'),{from:'2026-12-02T11:15:00.000Z',to:'2026-12-02T12:45:00.000Z'});
 assert.equal(sittingWindow('invalid'),null);
});
test('only known extra food options clear a clarification; named foods stay untouched',()=>{
 const named=['burger'];assert.equal(filterSittingQuestion(question(['burger','fries']),named,['French fries']),null);assert.deepEqual(named,['burger']);
 for(const options of [['burger','milkshake'],['burger','fries','milkshake'],[],['burger']]){const q=question(options);assert.equal(filterSittingQuestion(q,named,['French fries']),q);}
 const none=question(['fries'],'No food found');assert.equal(filterSittingQuestion(none,named,['French fries']),none);
 assert.equal(filterSittingQuestion(null,named,['French fries']),null);
});
