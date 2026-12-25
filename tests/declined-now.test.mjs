import test from 'node:test';
import assert from 'node:assert/strict';
import {declinedNow} from '../src/lib/social/declined-now.ts';
test('a decline counts only for the person who made it, until the server no longer lists the request',()=>{
 const has=(viewer,handle)=>declinedNow.has(declinedNow.read(),viewer,handle);
 declinedNow.add('a','mika');assert.ok(has('a','mika'));assert.ok(!has('b','mika'));
 declinedNow.settle('b',[]);declinedNow.settle('a',['mika']);assert.ok(has('a','mika'),'still listed: not heard of yet');
 declinedNow.settle('a',['leo']);assert.ok(!has('a','mika'),'gone from the list: asking again counts again');
 declinedNow.add('a','leo');declinedNow.remove('a','leo');assert.ok(!has('a','leo'));
});
