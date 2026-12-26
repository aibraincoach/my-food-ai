import assert from 'node:assert/strict';
import test from 'node:test';
import {validSubscription} from '../src/lib/push/send.ts';

const keys={p256dh:'a'.repeat(87),auth:'b'.repeat(22)};
const accepted=(endpoint,own=keys)=>validSubscription({endpoint,keys:own});

test('#2036 Chromium builds outside the stable channel can sign up for notifications',()=>{
 assert.equal(accepted('https://jmt17.google.com/fcm/send/made-up-token'),true);
 assert.equal(accepted('https://fcm.googleapis.com/fcm/send/made-up-token'),true);
});

test('#2036 only the exact host, under the same rules as the first one',()=>{
 for(const endpoint of [
  'https://google.com/fcm/send/x','https://www.google.com/fcm/send/x','https://jmt18.google.com/fcm/send/x',
  'https://a.jmt17.google.com/fcm/send/x','https://ajmt17.google.com/fcm/send/x','https://jmt17.google.com.example.test/fcm/send/x',
  'https://jmt17-google.com/fcm/send/x','https://jmt17.google.com@example.test/fcm/send/x','https://example.test/jmt17.google.com',
  'http://jmt17.google.com/fcm/send/x','https://jmt17.google.com:8443/fcm/send/x','https://user:pass@jmt17.google.com/fcm/send/x',
  'https://jmt17.google.com/'+'x'.repeat(4096),
 ])assert.equal(accepted(endpoint),false,endpoint.slice(0,80));
 assert.equal(accepted('https://jmt17.google.com/fcm/send/x',{p256dh:'short',auth:keys.auth}),false);
 assert.equal(accepted('https://jmt17.google.com/fcm/send/x',{p256dh:keys.p256dh,auth:'short'}),false);
});
