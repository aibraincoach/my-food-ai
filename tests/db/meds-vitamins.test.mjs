// Run on the isolated DB stack: node --env-file=.env.local --test --test-concurrency=1 tests/db/meds-vitamins.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createClient} from '@supabase/supabase-js';
import {admin, user, checked} from './helpers.mjs';

const takenAt = () => new Date(Date.now() - 60_000).toISOString();

test('meds & vitamins entries are owner-only for every action; signed-out callers cannot read or write', async () => {
  const db = admin(), first = await user(1), second = await user(2);
  const anon = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, {auth: {persistSession: false, autoRefreshToken: false}});
  let entry;
  try {
    entry = checked(await first.client.from('meds_vitamins').insert({user_id: first.user.id, name: 'Magnesium', amount: 200, unit: 'mg', taken_at: takenAt()}).select('id,name,amount,unit,taken_at').single());
    assert.equal(entry.name, 'Magnesium');
    assert.equal(checked(await first.client.from('meds_vitamins').select('id').eq('id', entry.id)).length, 1, 'owner reads own row');
    assert.deepEqual(checked(await second.client.from('meds_vitamins').select('id').eq('id', entry.id)), [], 'second account reads nothing');
    const foreignInsert = await second.client.from('meds_vitamins').insert({user_id: first.user.id, name: 'Zinc', amount: 10, unit: 'mg', taken_at: takenAt()});
    assert.ok(foreignInsert.error, 'second account cannot add for another person');
    const foreignUpdate = await second.client.from('meds_vitamins').update({name: 'Changed'}).eq('id', entry.id).select('id');
    assert.equal(foreignUpdate.data?.length ?? 0, 0, 'second account cannot change another row');
    const foreignDelete = await second.client.from('meds_vitamins').delete().eq('id', entry.id).select('id');
    assert.equal(foreignDelete.data?.length ?? 0, 0, 'second account cannot delete another row');
    const still = checked(await db.from('meds_vitamins').select('name').eq('id', entry.id).single());
    assert.equal(still.name, 'Magnesium');
    const anonRead = await anon.from('meds_vitamins').select('id').eq('id', entry.id);
    assert.ok(anonRead.error || (anonRead.data?.length ?? 0) === 0, 'signed-out read refused');
    const anonInsert = await anon.from('meds_vitamins').insert({user_id: first.user.id, name: 'Zinc', amount: 10, unit: 'mg', taken_at: takenAt()});
    assert.ok(anonInsert.error, 'signed-out insert refused');
    const anonUpdate = await anon.from('meds_vitamins').update({name: 'Changed'}).eq('id', entry.id);
    assert.ok(anonUpdate.error || (anonUpdate.data?.length ?? 0) === 0, 'signed-out update refused');
    const anonDelete = await anon.from('meds_vitamins').delete().eq('id', entry.id);
    assert.ok(anonDelete.error || (anonDelete.data?.length ?? 0) === 0, 'signed-out delete refused');
    const ownUpdate = checked(await first.client.from('meds_vitamins').update({amount: 0.5, name: 'Semaglutide'}).eq('id', entry.id).select('id,amount,name').single());
    assert.equal(ownUpdate.name, 'Semaglutide');
    assert.equal(Number(ownUpdate.amount), 0.5);
    checked(await first.client.from('meds_vitamins').delete().eq('id', entry.id));
    assert.deepEqual(checked(await db.from('meds_vitamins').select('id').eq('id', entry.id)), []);
    entry = null;
  } finally {
    if (entry) await db.from('meds_vitamins').delete().eq('id', entry.id);
    await first.client.auth.signOut({scope: 'local'});
    await second.client.auth.signOut({scope: 'local'});
  }
});

test('amount 0, a ninth unit, a 61-character name and two hours ahead are refused; decimals and 60 characters pass', async () => {
  const db = admin(), owner = await user(1);
  const base = {user_id: owner.user.id, name: 'Magnesium', amount: 200, unit: 'mg', taken_at: takenAt()};
  const inserted = [];
  try {
    for (const [label, overrides, code] of [
      ['amount 0', {amount: 0}, '23514'],
      ['negative amount', {amount: -5}, '23514'],
      ['ninth unit', {unit: 'oz'}, '23514'],
      ['61-character name', {name: 'x'.repeat(61)}, '23514'],
      ['two hours ahead', {taken_at: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString()}, '22023'],
      ['NaN amount', {amount: 'NaN'}, '23514'],
    ]) {
      const result = await db.from('meds_vitamins').insert({...base, ...overrides});
      assert.ok(result.error, label + ' was accepted');
      assert.equal(result.error.code, code, label);
    }
    const decimal = checked(await db.from('meds_vitamins').insert({...base, name: 'Semaglutide', amount: 0.5}).select('id,amount').single());
    inserted.push(decimal.id);
    assert.equal(Number(decimal.amount), 0.5);
    const sixty = checked(await db.from('meds_vitamins').insert({...base, name: 'x'.repeat(60)}).select('id').single());
    inserted.push(sixty.id);
    // Each of the eight units is accepted.
    for (const unit of ['mg', 'mcg', 'g', 'IU', 'mL', 'tablet', 'capsule', 'dose']) {
      const row = checked(await db.from('meds_vitamins').insert({...base, name: 'Unit ' + unit, unit}).select('id').single());
      inserted.push(row.id);
    }
  } finally {
    for (const id of inserted) await db.from('meds_vitamins').delete().eq('id', id);
    await owner.client.auth.signOut({scope: 'local'});
  }
});

test('entries are deleted with the profile', async () => {
  const db = admin();
  const email = `meds-cascade-${randomUUID()}@example.com`;
  const created = checked(await db.auth.admin.createUser({email, password: randomUUID(), email_confirm: true})).user;
  try {
    const profile = checked(await db.from('profiles').select('id').eq('id', created.id));
    if (!profile.length) checked(await db.from('profiles').insert({id: created.id, handle: 'meds_' + created.id.slice(0, 8)}).select('id').single());
    const row = checked(await db.from('meds_vitamins').insert({user_id: created.id, name: 'Vitamin D', amount: 1000, unit: 'IU', taken_at: takenAt()}).select('id').single());
    assert.ok(row.id);
    checked(await db.auth.admin.deleteUser(created.id));
    assert.deepEqual(checked(await db.from('meds_vitamins').select('id').eq('id', row.id)), [], 'entries cascade with the profile');
  } finally {
    await db.from('meds_vitamins').delete().eq('user_id', created.id);
    await db.auth.admin.deleteUser(created.id).catch(() => {});
  }
});
