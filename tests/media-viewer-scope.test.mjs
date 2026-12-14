import test from 'node:test';
import assert from 'node:assert/strict';
import {userMediaStore, sessionMediaStore} from '../src/lib/media/store/supabase.ts';

test('an owner capability cannot be minted for a different viewer, even with a permissive client', async () => {
  const owner = 'owner', path = 'owner/post/card.png'; let signs = 0;
  const db = {storage: {from: () => ({createSignedUrl: async () => {signs++; return {data: {signedUrl: 'private-owner-url'}, error: null};}})}};
  assert.equal((await userMediaStore(db, owner).signGet(path, 3600)).data?.signedUrl, 'private-owner-url');
  const foreign = await userMediaStore(db, 'viewer').signGet(path, 3600);
  assert.equal(foreign.data, null);
  assert.equal(foreign.error?.name, 'MediaFailure');
  assert.equal(foreign.error?.kind, 'denied');
  assert.equal(signs, 1, 'a foreign viewer cannot mint another capability');
});

test('unscoped readers take the viewer from their session, never the requested row owner', async () => {
  let sessionReads = 0;
  const access_token = 'h.' + Buffer.from(JSON.stringify({sub: 'viewer'})).toString('base64url') + '.s';
  const db = {auth: {getSession: async () => {sessionReads++; return {data: {session: {user: {id: 'viewer'}, access_token}}};}},
    storage: {from() {assert.fail('foreign path must not reach Storage');}}};
  const store = await sessionMediaStore(db);
  assert.equal(store.principal.userId, 'viewer');
  assert.equal((await store.signGetMany(['owner/post/card.png'], 3600)).data[0].failureKind, 'denied');
  assert.equal(sessionReads, 1);
  await assert.rejects(sessionMediaStore({auth: {getSession: async () => ({data: {session: null}})}}), /session is required/);
  await assert.rejects(sessionMediaStore({auth: {getSession: async () => ({data: {session: {user: {id: 'owner'}, access_token}}})}}), /identity does not match token/);
});
