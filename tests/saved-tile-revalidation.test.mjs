import test from 'node:test';import assert from 'node:assert/strict';import * as repair from '../src/lib/posts/saved-copy-repair.ts';
for(const [label,ml,expected] of [['Black tea, mug',300,{ml:300,caffeineMg:60}],['Coffee, cup',240,{ml:240,caffeineMg:96}],['Water, glass',500,{ml:500,caffeineMg:0}],['Water, bottle',1000,{ml:1000,caffeineMg:0}],['Water, glass',501,null],['Mystery brew, cup',240,null]])test(`saved tile ${label} ${ml} uses allowed server size and ignores forged amounts`,()=>{
 const input=repair.savedTileInput({label,ml,kind:'caffeine',amount:7,caffeineMg:999});if(expected===null)assert.equal(input,null);else{assert.equal(input.ml,expected.ml);assert.equal(input.caffeineMg,expected.caffeineMg);assert.equal(input.kind,label.startsWith('Water')?'water':'caffeine')}
});
