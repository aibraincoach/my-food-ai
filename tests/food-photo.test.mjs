import test from 'node:test';import assert from 'node:assert/strict';
import {hasFoodPhoto} from '../src/lib/posts/food-photo.ts';
test('#1771: only a food photo of the meal\'s own allows leftovers',()=>{
 assert.equal(hasFoodPhoto(undefined),false);
 assert.equal(hasFoodPhoto([]),false);
 assert.equal(hasFoodPhoto([{kind:'card'}]),false,'a text or barcode meal has only its generated card');
 assert.equal(hasFoodPhoto([{kind:'card'},{kind:'photo',not_eaten:true}]),false,'a leftovers photo alone is not a food photo');
 assert.equal(hasFoodPhoto([{kind:'photo',not_eaten:false},{kind:'card'}]),true);
 assert.equal(hasFoodPhoto([{kind:'photo'}]),true,'a slide without the leftovers mark is a food photo');
});
