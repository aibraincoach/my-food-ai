// #1871: choosing a new password from a reset link signs the person's other devices out.
// Disposable stack only. The link is made by the local sign-in service and no email is sent.
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createClient} from '@supabase/supabase-js';

const checked = result => { assert.ifError(result.error); return result.data; };

test('a password reset ends every earlier session and keeps the one that did the reset', async t => {
  assert.equal(process.env.MFA_TEST_DISPOSABLE, '1', 'Disposable stack required');
  assert.ok(['127.0.0.1', 'localhost'].includes(new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).hostname));
  const options = {auth: {persistSession: false, autoRefreshToken: false}};
  const device = () => createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, options);
  const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SECRET_KEY, options);
  const email = `reset-${randomUUID()}@example.com`, old = randomUUID(), chosen = randomUUID();
  const {user} = checked(await admin.auth.admin.createUser({email, password: old, email_confirm: true}));
  try {
    const phone = device(), laptop = device(), resetting = device();
    for (const client of [phone, laptop]) checked(await client.auth.signInWithPassword({email, password: old}));
    // Both can renew before the reset, so a refusal afterwards is the reset's doing.
    for (const client of [phone, laptop]) checked(await client.auth.refreshSession());

    const link = checked(await admin.auth.admin.generateLink({type: 'recovery', email}));
    checked(await resetting.auth.verifyOtp({type: 'recovery', token_hash: link.properties.hashed_token}));
    checked(await resetting.auth.updateUser({password: chosen}));

    for (const [name, client] of [['phone', phone], ['laptop', laptop]]) {
      const {session} = checked(await client.auth.getSession()), pass = session.access_token;
      const claims = JSON.parse(Buffer.from(pass.split('.')[1], 'base64url'));
      t.diagnostic(`${name}: the pass it already holds runs out ${claims.exp - Math.floor(Date.now() / 1000)} s after the reset`);
      assert.ok((await client.auth.getUser(pass)).error, `${name}: the sign-in service no longer knows the session`);
      assert.ok((await client.auth.refreshSession({refresh_token: session.refresh_token})).error, `${name}: the session cannot be renewed`);
    }
    checked(await resetting.auth.refreshSession());
    assert.ok((await device().auth.signInWithPassword({email, password: old})).error, 'the old password no longer works');
    checked(await device().auth.signInWithPassword({email, password: chosen}));
  } finally { checked(await admin.auth.admin.deleteUser(user.id)); }
});
