import assert from 'node:assert/strict';
import test from 'node:test';
import {bubbleLinkClass} from '../src/lib/posts/bubble.ts';
test('day links retain their recorded-day distinction',()=>{
 assert.equal(bubbleLinkClass(true),'text-text');
 assert.equal(bubbleLinkClass(false),'text-faint');
});
