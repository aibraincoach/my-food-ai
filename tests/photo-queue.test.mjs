import test from 'node:test';import assert from 'node:assert/strict';
import {reserveFeedPhoto,waitForFeedPhoto,MAX_PHOTO_WAIT_MS} from '../src/lib/posts/feed-photo.ts';
test('queued slots are FIFO and releases are idempotent',async()=>{
 const held=Array.from({length:4},()=>reserveFeedPhoto());assert.ok(held.every(Boolean));const order=[];
 const waiting=Array.from({length:20},(_,i)=>waitForFeedPhoto(new AbortController().signal).then(release=>{order.push(i);release();release();}));assert.equal(reserveFeedPhoto(),null);held.shift()();await Promise.all(waiting);assert.deepEqual(order,Array.from({length:20},(_,i)=>i));for(const release of held)release();
 const all=Array.from({length:4},()=>reserveFeedPhoto());try{assert.ok(all.every(Boolean));assert.equal(reserveFeedPhoto(),null);}finally{for(const release of all)release();}
});
test('an aborted waiter is removed and never consumes a later slot',async()=>{
 const held=Array.from({length:4},()=>reserveFeedPhoto()),controller=new AbortController(),first=waitForFeedPhoto(controller.signal);controller.abort();await assert.rejects(first);const next=waitForFeedPhoto(new AbortController().signal);held.shift()();const release=await next;release();for(const finish of held)finish();
});
test('the maximum queue wait rejects rather than retrying',async t=>{
 const held=Array.from({length:4},()=>reserveFeedPhoto());t.mock.timers.enable({apis:['setTimeout']});try{const waiting=waitForFeedPhoto(new AbortController().signal),rejected=assert.rejects(waiting,/wait exceeded/);t.mock.timers.tick(MAX_PHOTO_WAIT_MS);await rejected;}finally{t.mock.timers.reset();for(const release of held)release();}
});
