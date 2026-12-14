import * as cancellationModule from '../src/lib/cancellation.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const compile = file => ts.transpileModule(readFileSync(new URL(file, import.meta.url), 'utf8'), {compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022}}).outputText;
const files = new Map();
function load(name) {
  if (files.has(name)) return files.get(name);
  const exports = {}; files.set(name, exports);
  vm.runInNewContext(compile('../src/lib/media/store/' + name + '.ts'), {exports,
    require: specifier => {if(specifier==='@/lib/cancellation')return cancellationModule;if (specifier === 'server-only') return {}; if (specifier.startsWith('./')) return load(specifier.slice(2)); throw Error(specifier);},
    URL, Response, Headers, ReadableStream, TextDecoder, TextEncoder, atob, btoa, fetch, Error});
  return exports;
}
const browserExports = load('supabase');
const adapterExports = {...load('supabase-operations'), ...load('supabase-server')};
const {storageFailure} = adapterExports;
const streamingContext = userId => ({origin: 'https://storage.invalid', headers: {apikey: 'public', Authorization: 'Bearer h.' + Buffer.from(JSON.stringify({sub: userId})).toString('base64url') + '.s'}});
const supabaseMediaStore = (client, principal, streaming) => principal.kind === 'user' ? adapterExports.streamingUserMediaStore(client, principal.userId, streaming ?? streamingContext(principal.userId)) : adapterExports.serviceMediaStore(client, streaming);
const user = {kind: 'user', userId: 'alice'};
const client = handlers => ({storage: {from: name => {assert.equal(name, 'media'); return handlers;}}});

test('browser entry exports only the user constructor and its complete local import graph has no privileged module', () => {
  assert.deepEqual(Object.keys(browserExports), ['userMediaStore', 'sessionMediaStore']);
  const seen = new Set();
  function check(name) {
    if (seen.has(name)) return; seen.add(name);
    const source = readFileSync(new URL('../src/lib/media/store/' + name + '.ts', import.meta.url), 'utf8');
    assert.doesNotMatch(source, /process\.env|\bBuffer\b|['"]node:|supabase-server|s3-server|@aws-sdk|server-only/);
    const ast = ts.createSourceFile(name + '.ts', source, ts.ScriptTarget.Latest, true);
    for (const statement of ast.statements) {
      if (!ts.isImportDeclaration(statement) || statement.importClause?.isTypeOnly) continue;
      const path = statement.moduleSpecifier.text;
      if (path.startsWith('./')) check(path.slice(2));
    }
  }
  check('supabase');
  assert.match(readFileSync(new URL('../src/lib/media/store/supabase-server.ts', import.meta.url), 'utf8'), /^import 'server-only';/);
});

test('native errors distinguish missing, conflict and denial; unknown errors are failures', () => {
  for (const [status, kind] of [[404,'missing'],[409,'exists'],[401,'denied'],[403,'denied'],[400,'failed'],[503,'failed']]) {
    const cause = {statusCode: String(status), message: 'native'};
    const error = storageFailure(cause); assert.equal(error.kind, kind); assert.equal(error.cause, cause); assert.equal(error.message, 'native');
    assert.ok(error instanceof Error); assert.match(error.stack, /MediaFailure: native/);
  }
  assert.equal(storageFailure({status: 404}).kind, 'missing');
  assert.equal(storageFailure({code: 'NoSuchBucket', status: 400}).kind, 'failed');
});
test('Supabase optional download byte bound is an explicit post-read check',async()=>{
  let reads=0;
  const store=browserExports.userMediaStore(client({download:async()=>{reads++;return{data:new Blob(['large']),error:null};}}),'alice');
  assert.equal((await store.download('alice/p/a',{maxBytes:2})).error.kind,'failed');assert.equal(reads,1);
});
test('service scope still rejects malformed paths; empty removal makes no request', async () => {
  const store = adapterExports.serviceMediaStore({storage: {from() {assert.fail('unexpected storage call');}}});
  for (const path of ['a/../b', 'a/%2e%2e/b', 'a/%2fb', 'a/%5cb', 'a/%', 'a/x\nb', 'a/\u007fb']) assert.equal((await store.download(path)).error.kind, 'denied');
  assert.equal((await store.remove([])).error, null);
  assert.equal(load('types').mediaPathAllowed({kind: 'service'}, 'a/%252e%252e/b'), true, 'one decode leaves a literal encoded object-key segment');
});
test('user streaming credentials must name the same subject; remote cleartext origins are refused', () => {
  assert.throws(() => adapterExports.streamingUserMediaStore(client({}), 'alice', {origin: 'https://storage.invalid', headers: {apikey: 'x', Authorization: 'Bearer h.' + Buffer.from(JSON.stringify({sub: 'bob'})).toString('base64url') + '.s'}}), /does not match/);
  assert.throws(() => adapterExports.serviceMediaStore(client({}), {origin: 'http://remote.invalid', headers: {apikey: 'x', Authorization: 'Bearer service'}}), /Unsafe media origin/);
});
test('bulk signing keeps one SDK call and ordered errors without hiding valid photos beside a denied path', async () => {
  const entries = [{path: 'alice/p/a', signedUrl: 'exact', error: null}, {path: 'alice/p/b', signedUrl: '', error: 'missing'}]; let calls = 0;
  const store = browserExports.userMediaStore(client({createSignedUrls: async (paths, ttl) => {calls++; assert.ok(paths.every(path => path.startsWith('alice/'))); assert.equal(ttl, 3600); return {data: paths.length === 2 ? entries : paths.map(path => entries.find(entry => entry.path === path)), error: null};}}), 'alice');
  assert.equal((await store.signGetMany(entries.map(e => e.path), 3600)).data, entries);
  const mixed = await store.signGetMany(['alice/p/a', 'bob/p/b'], 3600);
  assert.equal(mixed.error, null); assert.equal(mixed.data[0].signedUrl, 'exact'); assert.equal(mixed.data[1].failureKind, 'denied'); assert.equal(mixed.data[1].signedUrl, null); assert.equal(calls, 2);
});
test('two explicit user principals cannot read, write, copy, delete, sign or list each other’s paths', async () => {
  const db = {storage: {from() {assert.fail('denial must happen before a storage call');}}};
  for (const id of ['alice', 'bob']) {
    const store = supabaseMediaStore(db, {kind: 'user', userId: id});
    const other = id === 'alice' ? 'bob' : 'alice';
    for (const path of [`${other}/post/0.jpg`, `${id}/../${other}/0.jpg`, `${id}//0.jpg`, `${id}/x\\y`, `${id}/%2e%2e/x`, `${id}/x%2fy`, `${id}/x%5cy`, `${id}/x%`, `${id}/x\ny`]) {
      for (const call of [() => store.download(path), () => store.put(path, new Uint8Array(), {contentType: 'image/jpeg', upsert: false}),
        () => store.copy(`${id}/post/0.jpg`, path), () => store.copy(path, `${id}/post/0.jpg`), () => store.remove([path]),
        () => store.signGet(path, 3600), () => store.signPut(path, {upsert: false}), () => store.list(path, {limit: 100}),
        () => store.get(path, {maxBytes: 10, signal: new AbortController().signal})]) assert.equal((await call()).error.kind, 'denied');
    }
  }
});
test('signing preserves exact URLs, upload tokens and upsert; client remains the injected RLS client', async () => {
  const url = 'https://fixture.invalid/storage/v1/object/sign/media/alice/p/card.png?token=unchanged';
  const store = supabaseMediaStore(client({
    createSignedUrl: async (path, ttl) => {assert.equal(path, 'alice/p/card.png'); assert.equal(ttl, 3600); return {data: {signedUrl: url}, error: null};},
    createSignedUploadUrl: async (path, options) => ({data: {signedUrl: url, token: options?.upsert ? 'renew' : 'first', path}, error: null}),
  }), user);
  assert.equal((await store.signGet('alice/p/card.png', 3600)).data.signedUrl, url);
  assert.equal((await store.signPut('alice/p/0.jpg', {upsert: false})).data.token, 'first');
  assert.equal((await store.signPut('alice/p/0.jpg', {upsert: true})).data.token, 'renew');
});
test('write-once conflict remains distinct so callers can read the winner without overwriting it', async () => {
  const writes = [];
  const store = supabaseMediaStore(client({upload: async (path, body, options) => {writes.push(options); return {error: {statusCode: '409'}};},
    download: async () => ({data: new Blob(['winner']), error: null})}), user);
  assert.equal((await store.put('alice/p/0.webp', new Uint8Array([1]), {contentType: 'image/webp', upsert: false})).error.kind, 'exists');
  assert.equal(await (await store.download('alice/p/0.webp')).data.text(), 'winner');
  assert.equal(writes.length, 1); assert.equal(writes[0].upsert, false);
});
test('copy stays server-side and both source and destination are checked', async () => {
  const calls = [];
  const store = supabaseMediaStore(client({copy: async (...args) => {calls.push(args); return {error: null};}}), user);
  assert.equal((await store.copy('alice/stage/0.jpg', 'alice/post/0.jpg')).data.path, 'alice/post/0.jpg');
  assert.deepEqual(calls, [['alice/stage/0.jpg', 'alice/post/0.jpg']]);
});
test('cursor pages bind directory and limit, preserve folders and refuse an unbounded listing', async () => {
  const offsets = [];
  const store = supabaseMediaStore(client({list: async (directory, options) => {
    offsets.push(options.offset); assert.equal(options.sortBy.column, 'name'); assert.equal(options.sortBy.order, 'asc');
    return {data: [{name: 'folder', id: null}, {name: 'one.jpg', id: 'id'}], error: null};
  }}), {kind: 'service'});
  let cursor;
  for (let n = 0; n < 100; n++) {
    const result = await store.list('alice/post', {limit: 2, cursor});
    assert.equal(result.error, null); assert.equal(result.data.entries[0].directory, true); cursor = result.data.nextCursor;
  }
  assert.equal((await store.list('alice/post', {limit: 2, cursor})).error.kind, 'failed');
  assert.equal((await store.list('alice/other', {limit: 2, cursor})).error.kind, 'failed');
  assert.equal((await store.list('alice/post', {limit: 3, cursor})).error.kind, 'failed');
  assert.equal(offsets.length, 100); assert.equal(offsets.at(-1), 198);
});
function streaming(request) {
  return supabaseMediaStore(client({}), user, {origin: 'https://storage.invalid', headers: {apikey: 'public', Authorization: 'Bearer h.' + Buffer.from(JSON.stringify({sub: 'alice'})).toString('base64url') + '.s'}, request});
}
test('streaming retains caller authorization, cancellation signal, HTTP headers and body', async () => {
  const signal = new AbortController().signal;
  const store = streaming(async (url, options) => {
    assert.equal(url.href, 'https://storage.invalid/storage/v1/object/authenticated/media/alice/p/0.jpg');
    assert.match(options.headers.Authorization, /^Bearer h\./); assert.equal(options.headers.apikey, 'public');
    assert.equal(options.signal, signal); assert.equal(options.redirect, 'error'); assert.equal(options.cache, 'no-store');
    return new Response('body', {headers: {'Content-Type': 'image/jpeg', ETag: 'exact'}});
  });
  const result = await store.get('alice/p/0.jpg', {maxBytes: 4, signal});
  assert.equal(result.error, null); assert.equal(result.data.headers.get('etag'), 'exact'); assert.equal(await result.data.text(), 'body');
});
test('only an explicit wrapped404 is a miss; policy400 and outages fail', async () => {
  for (const [response, kind] of [[Response.json({statusCode: '404'}, {status: 400}), 'missing'],
    [Response.json({statusCode: '400', error: 'InvalidJWT'}, {status: 400}), 'failed'],
    [new Response(null, {status: 403}), 'denied'], [new Response(null, {status: 503}), 'failed']]) {
    assert.equal((await streaming(async () => response).get('alice/p/0.jpg', {maxBytes: 100, signal: new AbortController().signal})).error.kind, kind);
  }
});
test('streaming byte bounds cancel oversized declared and chunked bodies', async () => {
  let cancelled = 0;
  const response = declared => new Response(new ReadableStream({start(c) {c.enqueue(new Uint8Array([1,2,3])); c.enqueue(new Uint8Array([4,5,6]));}, cancel() {cancelled++;}}), {headers: declared ? {'content-length': '6'} : {}});
  const declared = await streaming(async () => response(true)).get('alice/p/0.jpg', {maxBytes: 4, signal: new AbortController().signal});
  assert.equal(declared.error.kind, 'failed');
  const chunked = await streaming(async () => response(false)).get('alice/p/0.jpg', {maxBytes: 4, signal: new AbortController().signal});
  await assert.rejects(chunked.data.arrayBuffer(), /byte bound/); assert.equal(cancelled, 2);
});
test('caller abort interrupts a pending body read and cancels the upstream reader', async () => {
  const controller = new AbortController(); let cancelled = 0;
  const store = streaming(async () => new Response(new ReadableStream({cancel() {cancelled++;}})));
  const result = await store.get('alice/p/0.jpg', {maxBytes: 100, signal: controller.signal});
  const pending = result.data.arrayBuffer(); controller.abort(new Error('caller cancelled'));
  await assert.rejects(pending, /caller cancelled/); assert.equal(cancelled, 1);
});
test('invalid list entries fail instead of ending the listing successfully', async () => {
  const store = adapterExports.serviceMediaStore(client({list: async () => ({data: [{name: '%2e%2e', id: 'id'}], error: null})}));
  assert.equal((await store.list('alice/post', {limit: 100})).error.kind, 'failed');
});


test('pack-photo reconciliation keeps exact-byte checks and refuses foreign paths before Storage', async () => {
  let current = 'alice', downloads = 0, stored = new Blob(['photo']);
  const db = {auth: {getSession: async () => ({data: {session: current ? {user: {id: current}, access_token: 'h.' + Buffer.from(JSON.stringify({sub: current})).toString('base64url') + '.s'} : null}})},
    storage: {from: name => {assert.equal(name, 'media'); return {download: async (path, options, request) => {downloads++; assert.equal(path, 'alice/post/a.jpg'); assert.ok(request.signal instanceof AbortSignal); return {data: stored, error: null};}}}}};
  const exports = {};
  vm.runInNewContext(compile('../src/lib/media/pack-photo-upload.ts'), {exports, Blob, Uint8Array, AbortSignal,
    require: name => {if(name==='@/lib/cancellation')return cancellationModule;
      if (name === '@/lib/supabase/client') return {createClient: () => db};
      if (name === './store/supabase') return browserExports;
      if (name === './reencode' || name === '@/lib/posts/capture-failure') return {};
      throw Error(name);
    }});
  assert.equal(await exports.uploadedMatches('alice/post/a.jpg', new Blob(['photo'])), true);
  stored = new Blob(['other']);
  assert.equal(await exports.uploadedMatches('alice/post/a.jpg', new Blob(['photo'])), false);
  stored = new Blob(['larger-photo']);
  assert.equal(await exports.uploadedMatches('alice/post/a.jpg', new Blob(['photo'])), false);
  assert.equal(await exports.uploadedMatches('bob/post/a.jpg', new Blob(['other'])), false);
  current = null;
  assert.equal(await exports.uploadedMatches('alice/post/a.jpg', new Blob(['other'])), false);
  assert.equal(downloads, 3);
});


test('streaming fetch and pre-header abort failures return typed failures with their cause',async()=>{
  for(const cause of [Error('network down'),new DOMException('cancelled','AbortError')]){
    const store=adapterExports.streamingUserMediaStore(client({}), 'alice', {...streamingContext('alice'),request:async()=>{throw cause;}});
    const result=await store.get('alice/p/a.jpg',{maxBytes:10,signal:new AbortController().signal});
    assert.equal(result.error.kind,'failed');assert.equal(result.error.cause,cause);
  }
});
test('Supabase refuses header-shaped or invalid cacheControl before SDK upload',async()=>{
  const store=browserExports.userMediaStore(client({upload(){assert.fail('invalid seconds must not reach SDK');}}),'alice');
  for(const cacheControl of ['max-age=10','-1','1.5','Infinity','9007199254740992'])assert.equal((await store.put('alice/p/a',new Uint8Array([1]),{contentType:'image/jpeg',upsert:false,cacheControl})).error.kind,'failed');
});


test('Supabase signing bounds and removal cap refuse invalid input before the SDK',async()=>{
  let reads=0,bulk=0,uploads=0,removes=0;
  const store=browserExports.userMediaStore(client({createSignedUrl:async()=>{reads++;return{data:{signedUrl:'signed'},error:null};},createSignedUrls:async paths=>{bulk++;return{data:paths.map(path=>({path,signedUrl:'signed'})),error:null};},createSignedUploadUrl:async()=>{uploads++;return{data:{signedUrl:'put'},error:null};},remove:async()=>{removes++;return{data:[],error:null};}}),'alice');
  for(const ttl of [0,-1,7201,1.5,NaN,Infinity]){
    assert.equal((await store.signGet('alice/p/a',ttl)).error.kind,'failed');
    assert.equal((await store.signGetMany(['alice/p/a'],ttl)).error.kind,'failed');
    assert.equal((await store.signPut('alice/p/a',{upsert:false,expiresIn:ttl})).error.kind,'failed');
  }
  assert.equal((await store.remove(Array(1001).fill('alice/p/a'))).error.kind,'failed');
  assert.deepEqual([reads,bulk,uploads,removes],[0,0,0,0]);
  for(const ttl of [1,7200]){assert.equal((await store.signGet('alice/p/a',ttl)).error,null);assert.equal((await store.signGetMany(['alice/p/a'],ttl)).error,null);}
  assert.equal((await store.signPut('alice/p/a',{upsert:false,expiresIn:7200})).error,null);
  assert.equal((await store.signPut('alice/p/a',{upsert:false,expiresIn:1})).error.kind,'failed','Supabase fixed upload TTL cannot be shortened by its SDK');
  assert.equal((await store.remove(Array(1000).fill('alice/p/a'))).error,null);
  assert.deepEqual([reads,bulk,uploads,removes],[2,2,1,1]);
});

test('the database backup namespace is unavailable even to the service media store', () => {
  const {mediaPathAllowed} = load('types');
  for (const path of ['db-backups/archive.tar.age', '%64b-backups/archive.tar.age']) {
    assert.equal(mediaPathAllowed({kind: 'service'}, path), false);
  }
});
