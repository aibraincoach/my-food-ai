import test from 'node:test';
import assert from 'node:assert/strict';
import {delayAction} from '../src/lib/posts/delayed-action.ts';

test('delayed action waits, undo cancels, and pagehide commits once', t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 const prior=globalThis.window;globalThis.window=new EventTarget();
 try {
  const calls=[];delayAction(6000,keepalive=>calls.push(keepalive));
  t.mock.timers.tick(5999);assert.deepEqual(calls,[]);
  t.mock.timers.tick(1);assert.deepEqual(calls,[false]);
  window.dispatchEvent(new Event('pagehide'));assert.deepEqual(calls,[false]);
  const cancelled=delayAction(6000,()=>calls.push('cancelled'));cancelled.undo();cancelled.undo();
  t.mock.timers.tick(6000);window.dispatchEvent(new Event('pagehide'));assert.deepEqual(calls,[false]);
  delayAction(6000,keepalive=>calls.push(keepalive));
  window.dispatchEvent(new Event('pagehide'));window.dispatchEvent(new Event('pagehide'));
  t.mock.timers.tick(6000);assert.deepEqual(calls,[false,true]);
 }finally{if(prior===undefined)delete globalThis.window;else globalThis.window=prior;}
});

test('a deferred follow decline flushes once when the page becomes hidden',t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 const oldWindow=globalThis.window,oldDocument=globalThis.document;
 globalThis.window=new EventTarget();globalThis.document=new EventTarget();document.visibilityState='visible';
 try{const calls=[];delayAction(5000,keepalive=>calls.push(keepalive),{flushOnHidden:true});document.visibilityState='hidden';document.dispatchEvent(new Event('visibilitychange'));window.dispatchEvent(new Event('pagehide'));t.mock.timers.tick(5000);assert.deepEqual(calls,[true]);}
 finally{if(oldWindow===undefined)delete globalThis.window;else globalThis.window=oldWindow;if(oldDocument===undefined)delete globalThis.document;else globalThis.document=oldDocument;}
});

test('the existing Thread undo window survives switching tabs',t=>{
 t.mock.timers.enable({apis:['setTimeout']});const w=globalThis.window,d=globalThis.document;
 globalThis.window=new EventTarget();globalThis.document=new EventTarget();document.visibilityState='visible';
 try{const calls=[],action=delayAction(6000,keepalive=>calls.push(keepalive));document.visibilityState='hidden';document.dispatchEvent(new Event('visibilitychange'));assert.deepEqual(calls,[]);action.undo();t.mock.timers.tick(6000);assert.deepEqual(calls,[]);}
 finally{if(w===undefined)delete globalThis.window;else globalThis.window=w;if(d===undefined)delete globalThis.document;else globalThis.document=d;}
});
