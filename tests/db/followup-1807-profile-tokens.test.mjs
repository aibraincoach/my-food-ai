// Disposable local DB only: follow-up #1807 profile list hides owner keys.
// (The kind-owner refusal is covered at the action level in tests/anonymous-agent-action.test.mjs.)
// Run in the DB phase: node scripts/test.mjs --db tests/db/followup-1807-profile-tokens.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createClient} from '@supabase/supabase-js';
import {listProfileAgentTokens} from '../../src/lib/agents/profile-tokens.ts';

test('profile agent list hides owner keys', async () => {
  assert.equal(process.env.MFA_TEST_DISPOSABLE, '1');
  assert.ok(['127.0.0.1', 'localhost'].includes(new URL(process.env.SUPABASE_DB_URL).hostname), 'Disposable local database only');
  const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SECRET_KEY, {auth: {persistSession: false}});
  const userId = randomUUID();
  try {
    await admin.auth.admin.createUser({id: userId, email: `followup-1807-${userId}@invalid`, email_confirm: true});
    const now = new Date().toISOString();
    const rows = [
      {user_id: userId, name: 'Person token', mode: 'read_write', access_kind: 'token', token_hash: 'h1', token_last4: '0001', created_at: now, expires_at: null},
      {user_id: userId, name: 'Person link', mode: 'read_only', access_kind: 'link', token_hash: 'h2', token_last4: '0002', created_at: now},
      {user_id: userId, name: 'Owner key', mode: 'read_only', access_kind: 'owner', token_hash: 'h3', token_last4: '0003', created_at: now, expires_at: null},
    ];
    for (const row of rows) {
      const {error} = await admin.from('agent_tokens').insert(row);
      assert.ifError(error);
    }
    const listed = await listProfileAgentTokens(admin, userId);
    assert.deepEqual(listed.map(r => r.name).sort(), ['Person link', 'Person token']);
    assert.ok(listed.every(r => r.access_kind !== 'owner'));
  } finally {
    await admin.from('agent_tokens').delete().eq('user_id', userId);
    await admin.auth.admin.deleteUser(userId);
  }
});
