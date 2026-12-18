// #1732 (planner clause): the middleware skips its owner check for RSC requests,
// so the meal page's own read is the guard. A second account and a signed-out
// caller asking for another person's Only-me meal at /posts/<id> with header
// RSC: 1 must get no meal data.
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createClient} from '@supabase/supabase-js';
import {signInTestClient, signInAsTestUser} from '../../scripts/lib/session.mjs';
const checked = result => { assert.ifError(result.error); return result.data; };

test('an RSC request for another person\'s Only-me meal returns no meal data to a second account or signed out', async () => {
  assert.equal(process.env.MFA_TEST_DISPOSABLE, '1', 'Disposable stack required');
  for (const key of ['APP_URL', 'NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_DB_URL']) {
    assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(new URL(process.env[key]).hostname), key + ' must be loopback');
  }
  const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SECRET_KEY, {auth: {persistSession: false}});
  const {user: owner} = await signInTestClient(2);
  const {user: other} = await signInTestClient(1);
  const ownerCookie = await signInAsTestUser(2), otherCookie = await signInAsTestUser(1);
  const post = randomUUID(), caption = 'Only-me RSC fixture ' + post.slice(0, 8), when = new Date().toISOString();
  let inserted = false;
  try {
    checked(await admin.from('posts').insert({id: post, user_id: owner.id, caption, eaten_at: when, status: 'ready', visibility: 'only_me', analysis_initialized_at: when}));
    inserted = true;
    // The owner's own page loads normally (the planner's clause is about OTHER people's RSC requests).
    const own = await fetch(process.env.APP_URL + '/posts/' + post, {headers: {Cookie: ownerCookie + '; lang=en; time-zone=UTC'}, redirect: 'manual', signal: AbortSignal.timeout(30000)});
    const ownBody = await own.text();
    assert.equal(own.status, 200, 'the owner\'s own meal page loads');
    assert.ok(ownBody.includes(caption), 'the owner\'s page carries the meal caption');
    const get = cookie => fetch(process.env.APP_URL + '/posts/' + post, {headers: {RSC: '1', Accept: 'text/x-component', Cookie: (cookie ? cookie + '; ' : '') + 'lang=en; time-zone=UTC'}, redirect: 'manual', signal: AbortSignal.timeout(30000)});
    for (const [who, cookie] of [['second account', otherCookie], ['signed out', null]]) {
      const response = await get(cookie); const body = await response.text();
      assert.ok(!body.includes(caption), who + ' RSC request must not carry the Only-me meal caption');
      assert.ok(!body.includes(post), who + ' RSC request must not carry the Only-me meal id');
      // The page's own guard redirects a denied RSC render to '/' (307) — that carries no meal data.
      assert.ok([200,307,404].includes(response.status), who + ' RSC response status ' + response.status);
    }
    assert.notEqual(owner.id, other.id);
  } finally {
    if (inserted) await admin.from('posts').delete().eq('id', post);
  }
});
