// Saving a Meds & vitamins entry touches only its owner-only table: no model
// call, no post and no job. Routes are loaded with an in-memory Supabase stand-in.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as meds from '../src/lib/meds/meds.ts';
import * as store from '../src/lib/meds/store.ts';

function fakeDb({user = {id: 'owner'}, rows = []} = {}) {
  const calls = [];
  let nextId = 1;
  let table = rows.map(row => ({...row}));
  function builder(name, op, payload) {
    const filters = [];
    const orders = [];
    let range = null;
    const run = () => {
      if (name !== 'meds_vitamins') throw Error('Unexpected table ' + name);
      let selected = [...table];
      if (op === 'insert') {
        const row = {id: 'med-' + nextId++, created_at: new Date().toISOString(), ...payload};
        table.push(row);
        return {data: [row], error: null};
      }
      for (const [column, value] of filters) selected = selected.filter(row => row[column] === value);
      if (op === 'update') {
        for (const row of selected) Object.assign(row, payload);
        return {data: selected, error: null};
      }
      if (op === 'delete') {
        table = table.filter(row => !selected.includes(row));
        return {data: selected.map(row => ({id: row.id})), error: null};
      }
      for (const [column, ascending] of orders.slice().reverse()) {
        selected.sort((a, b) => String(a[column]).localeCompare(String(b[column])) * (ascending === false ? -1 : 1));
      }
      if (range) selected = selected.slice(range[0], range[1] + 1);
      return {data: selected, error: null};
    };
    const chain = {
      select() { return chain; },
      insert(value) { op = 'insert'; payload = value; return chain; },
      update(value) { op = 'update'; payload = value; return chain; },
      delete() { op = 'delete'; return chain; },
      eq(column, value) { filters.push([column, value]); return chain; },
      order(column, options = {}) { orders.push([column, options.ascending !== false]); return chain; },
      range(from, to) { range = [from, to]; return chain; },
      single() { const result = run(); return Promise.resolve({data: result.data[0] ?? null, error: result.error}); },
      maybeSingle() { const result = run(); return Promise.resolve({data: result.data[0] ?? null, error: result.error}); },
      then(resolve, reject) { try { return Promise.resolve(run()).then(resolve, reject); } catch (error) { return Promise.reject(error).then(resolve, reject); } },
    };
    return chain;
  }
  return {
    calls, table: () => table,
    auth: {getUser: async () => ({data: {user}})},
    from(name) { calls.push(name); return builder(name); },
  };
}

function loadRoute(file, db) {
  const required = [];
  const exports = {};
  const source = fs.readFileSync(new URL('../' + file, import.meta.url), 'utf8');
  const code = ts.transpileModule(source, {compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX}}).outputText;
  vm.runInNewContext(code, {exports, Response, console, require(name) {
    required.push(name);
    if (name === 'next/server') return {NextResponse: Response};
    if (name === '@/lib/supabase/server') return {createClient: async () => db};
    if (name === '@/lib/meds/meds') return meds;
    if (name === '@/lib/meds/store') return store;
    if (name === '@/lib/posts/items') return {isUuid: value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)};
    throw Error('Unexpected module ' + name);
  }});
  return {exports, required};
}

test('saving an entry makes no model call, creates no post and creates no job', async () => {
  const db = fakeDb();
  const {exports: route, required} = loadRoute('src/app/api/meds-vitamins/route.ts', db);
  let fetches = 0, modelCalls = 0;
  const priorFetch = globalThis.fetch;
  globalThis.fetch = async () => { fetches++; modelCalls++; throw Error('No network call is expected'); };
  try {
    const taken_at = new Date(Date.now() - 60_000).toISOString();
    const response = await route.POST(new Request('http://local/api/meds-vitamins', {
      method: 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({name: 'Magnesium', amount: 200, unit: 'mg', taken_at}),
    }));
    assert.equal(response.status, 201);
    const body = await response.json();
    assert.equal(body.entry.name, 'Magnesium');
    assert.equal(body.entry.amount, 200);
    assert.equal(body.entry.unit, 'mg');
    assert.equal(body.entry.takenAt, taken_at);
  } finally { globalThis.fetch = priorFetch; }
  assert.equal(fetches, 0);
  assert.equal(modelCalls, 0);
  assert.deepEqual([...new Set(db.calls)], ['meds_vitamins'], 'only the owner-only table is touched');
  assert.equal(db.table().length, 1);
  assert.equal(db.table()[0].user_id, 'owner');
  for (const name of required) assert.doesNotMatch(name, /pipeline|meta|prompts|openai|model|fdc|upload-manager/);
  const source = fs.readFileSync(new URL('../src/app/api/meds-vitamins/route.ts', import.meta.url), 'utf8') + fs.readFileSync(new URL('../src/lib/meds/store.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /from\(['"](posts|jobs)['"]\)|insert\([^)]*post_id/);
});

test('invalid entries are refused: amount 0, a ninth unit, a 61-character name and two hours ahead', async () => {
  const db = fakeDb();
  const {exports: route} = loadRoute('src/app/api/meds-vitamins/route.ts', db);
  const base = {name: 'Magnesium', amount: 200, unit: 'mg', taken_at: new Date().toISOString()};
  const cases = [
    {...base, amount: 0},
    {...base, amount: -1},
    {...base, amount: '200'},
    {...base, unit: 'oz'},
    {...base, name: 'x'.repeat(61)},
    {...base, name: '   '},
    {...base, taken_at: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString()},
  ];
  for (const body of cases) {
    const response = await route.POST(new Request('http://local/api/meds-vitamins', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)}));
    assert.equal(response.status, 400, JSON.stringify(body));
    assert.equal((await response.json()).message_code, 'medsEntryInvalid');
  }
  assert.equal(db.table().length, 0);
  // Decimals and exactly one hour ahead are allowed.
  const ok = await route.POST(new Request('http://local/api/meds-vitamins', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({...base, name: 'x'.repeat(60), amount: 0.5, taken_at: new Date(Date.now() + 59 * 60 * 1000).toISOString()})}));
  assert.equal(ok.status, 201);
});

test('edit and delete stay owner-only; signed-out callers get 401', async () => {
  const taken_at = new Date(Date.now() - 1000).toISOString();
  const db = fakeDb({rows: [{id: '11111111-1111-4111-8111-111111111111', user_id: 'owner', name: 'Vitamin D', amount: '1000', unit: 'IU', taken_at, created_at: taken_at}]});
  const {exports: item} = loadRoute('src/app/api/meds-vitamins/[id]/route.ts', db);
  const id = '11111111-1111-4111-8111-111111111111';
  const patched = await item.PATCH(new Request('http://local/api/meds-vitamins/' + id, {method: 'PATCH', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({name: 'Vitamin D3', amount: 2000, unit: 'IU', taken_at})}), {params: Promise.resolve({id})});
  assert.equal(patched.status, 200);
  assert.equal((await patched.json()).entry.name, 'Vitamin D3');
  assert.equal(db.table()[0].amount, 2000);
  const missing = await item.DELETE(new Request('http://local/api/meds-vitamins/22222222-2222-4222-8222-222222222222', {method: 'DELETE'}), {params: Promise.resolve({id: '22222222-2222-4222-8222-222222222222'})});
  assert.equal(missing.status, 404);
  const deleted = await item.DELETE(new Request('http://local/api/meds-vitamins/' + id, {method: 'DELETE'}), {params: Promise.resolve({id})});
  assert.equal(deleted.status, 204);
  assert.equal(db.table().length, 0);

  const signedOut = fakeDb({user: null});
  const {exports: anon} = loadRoute('src/app/api/meds-vitamins/route.ts', signedOut);
  assert.equal((await anon.POST(new Request('http://local/api/meds-vitamins', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({name: 'Magnesium', amount: 200, unit: 'mg', taken_at})}))).status, 401);
  const {exports: anonItem} = loadRoute('src/app/api/meds-vitamins/[id]/route.ts', signedOut);
  assert.equal((await anonItem.DELETE(new Request('http://local', {method: 'DELETE'}), {params: Promise.resolve({id})})).status, 401);
});

test('recent names come back newest first, distinct, at most eight', async () => {
  const rows = ['Magnesium', 'Vitamin D', 'Magnesium', 'Semaglutide', 'Zinc', 'Iron', 'B12', 'Folate', 'Calcium', 'Potassium']
    .map((name, index) => ({id: 'm' + index, user_id: 'owner', name, amount: 1, unit: 'mg', taken_at: new Date(Date.UTC(2026, 11, 17, 12, index)).toISOString()}));
  const db = fakeDb({rows});
  const {exports: route} = loadRoute('src/app/api/meds-vitamins/route.ts', db);
  const response = await route.GET();
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(body.recent, ['Potassium', 'Calcium', 'Folate', 'B12', 'Iron', 'Zinc', 'Semaglutide', 'Magnesium']);
  assert.equal(body.recent.length, 8);
});

test('a 22023 trigger refusal maps to 400 invalid, not 503', async () => {
  const db = fakeDb();
  db.from = () => { throw Object.assign(new Error('trigger refused'), {code: '22023'}); };
  const {exports: route} = loadRoute('src/app/api/meds-vitamins/route.ts', db);
  const response = await route.POST(new Request('http://local/api/meds-vitamins', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({name: 'Zinc', amount: 10, unit: 'mg', taken_at: new Date().toISOString()})}));
  assert.equal(response.status, 400);
  assert.equal((await response.json()).message_code, 'medsEntryInvalid');
});

test('a 22023 trigger refusal on PATCH also maps to 400 invalid', async () => {
  const db = fakeDb({rows: [{id: '11111111-1111-4111-8111-111111111111', user_id: 'owner', name: 'Zinc', amount: 10, unit: 'mg', taken_at: new Date().toISOString(), created_at: new Date().toISOString()}]});
  db.from = () => { throw Object.assign(new Error('trigger refused'), {code: '22023'}); };
  const {exports: item} = loadRoute('src/app/api/meds-vitamins/[id]/route.ts', db);
  const id = '11111111-1111-4111-8111-111111111111';
  const response = await item.PATCH(new Request('http://local/api/meds-vitamins/' + id, {method: 'PATCH', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({name: 'Zinc', amount: 10, unit: 'mg', taken_at: new Date().toISOString()})}), {params: Promise.resolve({id})});
  assert.equal(response.status, 400);
  assert.equal((await response.json()).message_code, 'medsEntryInvalid');
});
