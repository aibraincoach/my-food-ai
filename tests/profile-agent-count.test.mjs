// Follow-up #1807 item 4: the profile row must not count owner keys.
// Drives the real ConnectAgentRow through its real query chain; the fake client
// only records the chain and applies the recorded filters, it never re-asks.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {createRequire} from 'node:module';
const require = createRequire(import.meta.url);
const React = require('react');
const {renderToStaticMarkup} = require('react-dom/server');

function applyFilters(rows, filters) {
  return rows.filter(row => filters.every(([op, key, value]) => {
    if (op === 'eq') return row[key] === value;
    if (op === 'neq') return row[key] !== value;
    if (op === 'is') return row[key] === value;
    throw Error('unexpected filter ' + op);
  }));
}

function loadRow(rows) {
  const calls = [];
  const client = {
    from(table) {
      calls.push(['from', table]);
      const filters = [];
      const chain = {
        select(col, opts) { calls.push(['select', col, opts]); return chain; },
        eq(key, value) { calls.push(['eq', key, value]); filters.push(['eq', key, value]); return chain; },
        neq(key, value) { calls.push(['neq', key, value]); filters.push(['neq', key, value]); return chain; },
        is(key, value) { calls.push(['is', key, value]); filters.push(['is', key, value]); return chain; },
        then(resolve) { resolve({count: applyFilters(rows, filters).length, error: null}); },
      };
      return chain;
    },
  };
  const t = (key, vars) => key === 'connectedCount' ? `${vars.count} connected` : key;
  const source = ts.transpileModule(fs.readFileSync('src/components/ConnectAgentRow.tsx', 'utf8'), {
    compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX},
  }).outputText;
  const exports = {};
  vm.runInNewContext(source, {exports, React, require(name) {
    if (name === 'react/jsx-runtime') return require('react/jsx-runtime');
    if (name === 'next-intl/server') return {getTranslations: async () => t, getLocale: async () => 'en'};
    if (name === '@/i18n/format') return {formatNumber: (locale, value) => String(value)};
    if (name === 'next/link') return {default: ({children, ...props}) => React.createElement('a', props, children)};
    if (name === '@/lib/supabase/server') return {createClient: async () => client};
    throw Error(name);
  }});
  return {Row: exports.default, calls};
}

async function render(userId, rows) {
  const {Row, calls} = loadRow(rows);
  const html = renderToStaticMarkup(await Row({userId}));
  return {html, calls};
}

const userId = '11111111-1111-4111-8111-111111111111';
const ownerRow = {user_id: userId, access_kind: 'owner', revoked_at: null};
const normalRow = {user_id: userId, access_kind: 'token', revoked_at: null};
const revokedRow = {user_id: userId, access_kind: 'token', revoked_at: '2026-12-20T06:00:00Z'};

test('an owner with only an owner key counts 0 and sees Connect', async () => {
  const {html, calls} = await render(userId, [ownerRow]);
  assert.equal(calls.length, 5);
  assert.deepEqual(calls[0], ['from', 'agent_tokens']);
  assert.equal(calls[1][0], 'select');
  assert.equal(calls[1][1], 'id');
  assert.equal(calls[1][2].count, 'exact');
  assert.equal(calls[1][2].head, true);
  assert.deepEqual(calls[2], ['eq', 'user_id', userId]);
  assert.deepEqual(calls[3], ['neq', 'access_kind', 'owner']);
  assert.deepEqual(calls[4], ['is', 'revoked_at', null]);
  assert.ok(html.includes('connect'));
  assert.equal(html.includes('title'), false);
});

test('one normal key plus one owner key counts 1', async () => {
  const {html} = await render(userId, [normalRow, ownerRow]);
  assert.ok(html.includes('1 connected'));
});

test('a revoked normal key counts 0', async () => {
  const {html} = await render(userId, [revokedRow, ownerRow]);
  assert.ok(html.includes('connect'));
});
