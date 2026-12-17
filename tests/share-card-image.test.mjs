// node --import ./scripts/lib/server-only.mjs --import tsx --test tests/share-card-image.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {createRequire} from 'node:module';
import {isOwnedShareCardImagePath, shareCardImageDirectory, shareCardImagePath} from '../src/lib/media/paths.ts';
import {mediaPathAllowed} from '../src/lib/media/store/types.ts';

const owner = '11111111-1111-4111-8111-111111111111';
const post = '22222222-2222-4222-8222-222222222222';
const other = '33333333-3333-4333-8333-333333333333';
const fingerprint = 'a'.repeat(32);
const translated = path => ts.transpileModule(fs.readFileSync(new URL(path, import.meta.url), 'utf8'), {compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022}}).outputText;

function memoryStore() {
  const objects = new Map();
  const store = {
    objects,
    async download(path) {
      const bytes = objects.get(path);
      if (!bytes) return {data: null, error: {kind: 'missing', message: 'missing'}};
      return {data: {arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)}, error: null};
    },
    async put(path, body) {
      if (objects.has(path)) return {data: null, error: {kind: 'exists', message: 'exists'}};
      objects.set(path, new Uint8Array(body));
      return {data: {path}, error: null};
    },
    async list(directory) {
      const prefix = directory + '/';
      const entries = new Map();
      for (const key of objects.keys()) {
        if (!key.startsWith(prefix)) continue;
        const rest = key.slice(prefix.length), slash = rest.indexOf('/');
        if (slash === -1) entries.set(rest, {name: rest, directory: false});
        else entries.set(rest.slice(0, slash), {name: rest.slice(0, slash), directory: true});
      }
      return {data: {entries: [...entries.values()], nextCursor: null}, error: null};
    },
    async remove(paths) {
      for (const path of paths) objects.delete(path);
      return {data: null, error: null};
    },
  };
  return store;
}

function loadService(store, snapshots, events) {
  const exports = {};
  const modules = {
    'server-only': {},
    '@/lib/media/store/write-server': {serviceWriteMediaStore: async () => store},
    '@/lib/media/store/read-server': {withR2Reads: async value => value},
    '@/lib/media/paths': {isOwnedShareCardImagePath, shareCardImageDirectory, shareCardImagePath},
    '@/lib/worker/errors': {ioError: (message, cause, status) => Object.assign(new Error(message), {cause, status})},
    '@/lib/nutrition/totals': {requireStoredNutrition: value => value, toNumber: value => Number(value) || 0},
    '@/lib/brand': {APP_NAME: 'No Excuses Food App'},
    './render-zone': {readStoredCardData: async (admin, userId, source, variant, locale) => {
      events.reads.push({userId, locale, names: source.items.map(item => item.name)});
      return {locale, items: source.items};
    }},
    './results-card': {renderCardPng: async ({data, locale, brand, itemLimit}) => {
      events.renders.push({locale, brand, itemLimit, names: data.items.map(item => item.name), calories: data.items.map(item => item.calories)});
      return new TextEncoder().encode(`PNG:${locale}:${brand}:` + data.items.map(item => `${item.name}:${item.portion_grams}`).join(','));
    }},
  };
  const admin = {rpc: async name => {
    assert.equal(name, 'results_card_snapshot');
    return {data: snapshots.current, error: null, status: 200};
  }};
  vm.runInNewContext(translated('../src/lib/pipeline/share-card-image.ts'), {
    exports, require: name => {if (name in modules) return modules[name]; throw Error('Unexpected module ' + name);},
    process: {env: {}}, Uint8Array, TextEncoder, Error, RegExp, Set, Math,
  });
  const deferred = [];
  const shareCardImage = (admin, input) => exports.shareCardImage(admin, {...input, defer: task => { deferred.push(task); }});
  const flushDeferred = async () => { while (deferred.length) await deferred.shift()(); };
  return {shareCardImage, flushDeferred, admin};
}

const meal = (name, grams, fp = fingerprint) => ({
  user_id: owner, eaten_at: '2026-12-17T12:00:00Z', fingerprint: fp,
  items: [{item: {id: 'item-1', name, portion_grams: grams}, nutrition: {calories: 252, protein_g: 5.6, carbs_g: 55.5, fat_g: 0.5, fibre_g: 0.5, sugar_g: 0.1, sodium_mg: 2, micronutrients: []}}],
});

test('same meal, language and fingerprint renders once and stores one object', async () => {
  const store = memoryStore(), events = {renders: [], reads: []}, snapshots = {current: meal('ご飯', 150)};
  const {shareCardImage, admin} = loadService(store, snapshots, events);
  const first = await shareCardImage(admin, {userId: owner, postId: post, locale: 'ja'});
  const second = await shareCardImage(admin, {userId: owner, postId: post, locale: 'ja'});
  assert.equal(first.rendered, true);
  assert.equal(second.rendered, false);
  assert.deepEqual(Buffer.from(first.bytes), Buffer.from(second.bytes));
  assert.equal(first.path, shareCardImagePath(owner, post, 'ja', fingerprint));
  assert.equal(events.renders.length, 1);
  assert.equal(events.renders[0].locale, 'ja');
  assert.equal(events.renders[0].brand, 'No Excuses Food App');
  assert.equal(events.renders[0].itemLimit, 5);
  assert.deepEqual(events.renders[0].calories, [252]);
  assert.equal(events.reads[0].locale, 'ja');
  assert.deepEqual([...store.objects.keys()], [first.path]);
});

test('changing an item amount makes a new picture and removes the old object', async () => {
  const store = memoryStore(), events = {renders: [], reads: []}, snapshots = {current: meal('Cooked rice', 150)};
  const {shareCardImage, flushDeferred, admin} = loadService(store, snapshots, events);
  const first = await shareCardImage(admin, {userId: owner, postId: post, locale: 'en'});
  snapshots.current = meal('Cooked rice', 300, 'b'.repeat(32));
  const second = await shareCardImage(admin, {userId: owner, postId: post, locale: 'en'});
  assert.equal(second.rendered, true);
  assert.notEqual(second.path, first.path);
  assert.equal(events.renders.length, 2);
  await flushDeferred();
  assert.equal(store.objects.has(first.path), false);
  assert.deepEqual([...store.objects.keys()], [second.path]);
  assert.deepEqual(Buffer.from(second.bytes), Buffer.from('PNG:en:No Excuses Food App:Cooked rice:300'));
});

test('language is part of the key and stays isolated from other languages', async () => {
  const store = memoryStore(), events = {renders: [], reads: []}, snapshots = {current: meal('Rice', 150)};
  const {shareCardImage, admin} = loadService(store, snapshots, events);
  const ja = await shareCardImage(admin, {userId: owner, postId: post, locale: 'ja'});
  const en = await shareCardImage(admin, {userId: owner, postId: post, locale: 'en'});
  assert.notEqual(ja.path, en.path);
  assert.equal(events.renders.length, 2);
  assert.deepEqual(new Set(store.objects.keys()), new Set([ja.path, en.path]));
});

test('snapshot for another owner is refused without rendering', async () => {
  const store = memoryStore(), events = {renders: [], reads: []}, snapshots = {current: meal('Rice', 150)};
  const {shareCardImage, admin} = loadService(store, snapshots, events);
  assert.equal(await shareCardImage(admin, {userId: other, postId: post, locale: 'en'}), null);
  assert.equal(events.renders.length, 0);
  assert.equal(store.objects.size, 0);
});

test('deleting the meal removes its share card pictures through media cleanup', async () => {
  const cleanup = createRequire(import.meta.url)('../src/lib/worker/jobs/media_cleanup.ts').default;
  const cardPath = shareCardImagePath(owner, post, 'ja', fingerprint);
  const pipelineCard = `${owner}/${post}/cards/44444444-4444-4444-8444-444444444444/card.png`;
  const foreign = `${other}/${post}/cards/share/ja/${fingerprint}/card.png`;
  const objects = new Map([cardPath, pipelineCard, foreign].map(path => [path, new Uint8Array([1])]));
  const removed = [];
  const prefix = `${owner}/${post}`;
  const list = async directory => {
    const base = directory + '/', entries = new Map();
    for (const key of objects.keys()) {
      if (!key.startsWith(base)) continue;
      const rest = key.slice(base.length), slash = rest.indexOf('/');
      if (slash === -1) entries.set(rest, {name: rest, id: 'object'});
      else entries.set(rest.slice(0, slash), {name: rest.slice(0, slash), id: null});
    }
    return {data: [...entries.values()], error: null};
  };
  const admin = {
    from(table) {
      assert.ok(['post_media', 'post_upload_drafts'].includes(table));
      const filters = [];
      return {
        select() { assert.equal(table, 'post_media'); return this; },
        like(column, value) { assert.equal(column, 'storage_path'); assert.equal(value, `${prefix}/%`); return this; },
        async limit() { return {data: [], error: null}; },
        delete() { assert.equal(table, 'post_upload_drafts'); return this; },
        eq(column, value) { filters.push([column, value]); return this; },
        then(resolve) {
          assert.deepEqual(filters, [['id', post], ['user_id', owner], ['published', false]]);
          return Promise.resolve({error: null}).then(resolve);
        },
      };
    },
    storage: {from: () => ({list, remove: async paths => {
      removed.push(...paths);
      for (const path of paths) objects.delete(path);
      return {error: null};
    }})},
  };
  await cleanup(admin, {post_id: null, payload: {owner_id: owner, deleted_post_id: post, paths: []}});
  assert.ok(removed.includes(cardPath));
  assert.ok(removed.includes(pipelineCard));
  assert.deepEqual([...objects.keys()], [foreign]);
});

function loadRoute({user, postRow, serviceResult = new Uint8Array([137, 80, 78, 71])}) {
  const calls = {service: [], admin: 0, query: []};
  const query = {
    select() { return this; },
    eq(column, value) { calls.query.push([column, value]); return this; },
    async maybeSingle() { return {data: postRow, error: null}; },
  };
  const db = {auth: {async getUser() { return {data: {user}, error: null}; }}, from(table) { assert.equal(table, 'posts'); return query; }};
  const exports = {};
  const afterTasks = [];
  const modules = {
    'next/server': {after: task => { afterTasks.push(task); }},
    '@/lib/supabase/server': {createClient: async () => db},
    '@/lib/supabase/admin': {createAdminClient: () => { calls.admin++; return {}; }},
    '@/lib/posts/items': {isUuid: value => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)},
    '@/lib/pipeline/share-card-image': {shareCardImage: async (admin, input) => { calls.service.push(input); return {bytes: serviceResult, path: 'path', rendered: true}; }},
  };
  vm.runInNewContext(translated('../src/app/api/posts/[id]/card-image/route.ts'), {
    exports, require: name => {if (name in modules) return modules[name]; throw Error('Unexpected module ' + name);},
    Response, Blob, Uint8Array, Promise,
  });
  return {route: exports, calls, params: {params: Promise.resolve({id: post})}, afterTasks};
}

test('signed-out and other-account requests get 404 and never reach the card service', async () => {
  const signedOut = loadRoute({user: null, postRow: null});
  const anon = await signedOut.route.POST(new Request('http://fixture.invalid', {method: 'POST'}), signedOut.params);
  assert.equal(anon.status, 404);
  assert.equal(await anon.text(), '');
  assert.deepEqual(signedOut.calls.service, []);
  assert.equal(signedOut.calls.admin, 0);

  const stranger = loadRoute({user: {id: other}, postRow: null});
  const denied = await stranger.route.POST(new Request('http://fixture.invalid', {method: 'POST'}), stranger.params);
  assert.equal(denied.status, 404);
  assert.equal(await denied.text(), '');
  assert.deepEqual(stranger.calls.service, []);
  assert.equal(stranger.calls.admin, 0);
  assert.deepEqual(stranger.calls.query, [['id', post], ['user_id', other]]);
  assert.equal(stranger.route.GET, undefined);
  // The stored object path belongs to the owner; another user's media principal cannot read it.
  const path = shareCardImagePath(owner, post, 'ja', fingerprint);
  assert.equal(mediaPathAllowed({kind: 'user', userId: other}, path), false);
  assert.equal(isOwnedShareCardImagePath(path, other, post), false);
  assert.equal(mediaPathAllowed({kind: 'user', userId: owner}, path), true);
});

test('owner request renders in the requested or author locale and returns the PNG privately', async () => {
  for (const [author_locale, expected] of [['ja', 'ja'], ['en', 'en'], [null, 'en']]) {
    const fixture = loadRoute({user: {id: owner}, postRow: {id: post, status: 'ready', author_locale}});
    const response = await fixture.route.POST(new Request('http://fixture.invalid', {method: 'POST'}), fixture.params);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'image/png');
    assert.match(response.headers.get('cache-control'), /private.*no-store/);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), Buffer.from([137, 80, 78, 71]));
    assert.equal(fixture.calls.service.length, 1);
    const serviceInput = JSON.parse(JSON.stringify(fixture.calls.service[0]));
    assert.equal(typeof fixture.calls.service[0].defer, 'function', 'route hands cleanup to Next after()');
    delete serviceInput.defer;
    assert.deepEqual(serviceInput, {userId: owner, postId: post, locale: expected});
    assert.equal(fixture.calls.admin, 1);
  }
  for (const [author_locale, requested, expected] of [['en', 'ja', 'ja'], ['ja', 'en', 'en'], ['en', 'fr', 'en'], ['en', null, 'en']]) {
    const fixture = loadRoute({user: {id: owner}, postRow: {id: post, status: 'ready', author_locale}});
    const response = await fixture.route.POST(new Request('http://fixture.invalid', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({locale: requested})}), fixture.params);
    assert.equal(response.status, 200);
    assert.equal(fixture.calls.service[0].locale, expected);
  }
  const invalid = loadRoute({user: {id: owner}, postRow: null});
  const response = await invalid.route.POST(new Request('http://fixture.invalid', {method: 'POST'}), {params: Promise.resolve({id: 'not-a-uuid'})});
  assert.equal(response.status, 404);
  assert.equal(invalid.calls.admin, 0);
  const notReady = loadRoute({user: {id: owner}, postRow: {id: post, status: 'processing', author_locale: 'en'}});
  const notReadyResponse = await notReady.route.POST(new Request('http://fixture.invalid', {method: 'POST'}), notReady.params);
  assert.equal(notReadyResponse.status, 404, 'a non-ready meal has no share card picture');
  assert.equal(notReady.calls.service.length, 0);
});
