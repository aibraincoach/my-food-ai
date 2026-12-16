import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

function load({person = null, previous = null, error = null} = {}) {
  const calls = [];
  const exports = {};
  const db = {
    auth: {getUser: async () => ({data: {user: null}, error: null})},
    rpc: async (name, args) => { calls.push({name, args}); return {data: previous, error}; },
  };
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/app/(tabs)/people/[handle]/page.tsx', import.meta.url), 'utf8'), {
    compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX},
  }).outputText, {
    exports, URL, Promise,
    require(name) {
      if (name === 'react/jsx-runtime') return {jsx: (type, props) => ({type, props}), jsxs: (type, props) => ({type, props}), Fragment: 'fragment'};
      if (name === 'next/server') return {connection: async () => {}};
      if (name === 'next/navigation') return {
        redirect: url => { throw Object.assign(Error('redirect'), {url}); },
        notFound: () => { throw Object.assign(Error('notFound'), {notFound: true}); },
      };
      if (name === '@/lib/supabase/server') return {createClient: async () => db};
      if (name === '@/lib/social/read') return {readSocialPerson: async () => person, readProfileCards: async () => []};
      if (name === '@/lib/posts/feed-cursor') return {encodeFeedCursor: () => 'cursor'};
      if (name === '@/lib/social/visibility') return {socialHandle: value => typeof value === 'string' ? value.trim() || null : null};
      if (name === '@/components/social/PersonProfile') return {default: 'person-profile'};
      if (name === '@/components/social/SocialHeader') return {default: 'social-header'};
      throw Error('Unexpected dependency ' + name);
    },
  });
  return {page: params => exports.default({params: Promise.resolve(params)}), calls};
}

test('an unknown handle redirects to the current handle while the old-handle reservation is active', async () => {
  const {page, calls} = load({previous: 'new_handle'});
  await assert.rejects(page({handle: 'old_handle'}), error => {
    assert.equal(error.url, '/people/new_handle');
    return true;
  });
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [{name: 'resolve_previous_handle', args: {p_handle: 'old_handle'}}]);
});

test('the followers/following pages return not-found without a reservation and surface RPC errors', async () => {
  const load = ({previous = null, error = null} = {}) => {
    const exports = {};
    const db = {
      auth: {getUser: async () => ({data: {user: {id: 'viewer'}}, error: null})},
      rpc: async name => ({data: name === 'resolve_previous_handle' ? previous : [], error}),
    };
    vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/app/(tabs)/people/[handle]/[list]/page.tsx', import.meta.url), 'utf8'), {
      compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX},
    }).outputText, {
      exports, URL, Promise,
      require(name) {
        if (name === 'react/jsx-runtime') return {jsx: (type, props) => ({type, props}), jsxs: (type, props) => ({type, props}), Fragment: 'fragment'};
        if (name === 'next/server') return {connection: async () => {}};
        if (name === 'next/navigation') return {
          redirect: url => { throw Object.assign(Error('redirect'), {url}); },
          notFound: () => { throw Object.assign(Error('notFound'), {notFound: true}); },
        };
        if (name === 'next-intl/server') return {getTranslations: async () => key => key};
        if (name === '@/lib/supabase/server') return {createClient: async () => db};
        if (name === '@/lib/social/read') return {readSocialPerson: async () => null};
        if (name === '@/lib/social/visibility') return {socialHandle: value => typeof value === 'string' ? value.trim() || null : null};
        if (name === '@/components/social/SocialHeader') return {default: 'social-header'};
        if (name === '@/components/social/ConnectionList') return {default: 'connection-list'};
        throw Error('Unexpected dependency ' + name);
      },
    });
    return exports.default({params: Promise.resolve({handle: 'old_handle', list: 'followers'})});
  };
  await assert.rejects(load({previous: null}), error => error.notFound === true);
  await assert.rejects(load({error: {message: 'down'}}), error => error.notFound !== true && /Person could not be read/.test(error.message));
});

test('an unknown handle without an active reservation is a plain not-found', async () => {
  const {page} = load({previous: null});
  await assert.rejects(page({handle: 'never_used'}), error => error.notFound === true);
});

test('a reserved-handle lookup failure does not masquerade as not-found', async () => {
  const {page} = load({error: {message: 'down'}});
  await assert.rejects(page({handle: 'old_handle'}), error => error.notFound !== true && /Person could not be read/.test(error.message));
});

test('a current handle never consults handle history', async () => {
  const {page, calls} = load({person: {handle: 'current', follow_state: 'none'}});
  const tree = await page({handle: 'current'});
  assert.equal(tree.type, 'main');
  assert.equal(calls.length, 0);
});

test('an old handle on the followers/following pages redirects to the current handle list', async () => {
  const calls = [];
  const exports = {};
  const db = {
    auth: {getUser: async () => ({data: {user: {id: 'viewer'}}, error: null})},
    rpc: async (name, args) => { calls.push({name, args}); return {data: name === 'resolve_previous_handle' ? 'new_handle' : [], error: null}; },
  };
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/app/(tabs)/people/[handle]/[list]/page.tsx', import.meta.url), 'utf8'), {
    compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX},
  }).outputText, {
    exports, URL, Promise,
    require(name) {
      if (name === 'react/jsx-runtime') return {jsx: (type, props) => ({type, props}), jsxs: (type, props) => ({type, props}), Fragment: 'fragment'};
      if (name === 'next/server') return {connection: async () => {}};
      if (name === 'next/navigation') return {
        redirect: url => { throw Object.assign(Error('redirect'), {url}); },
        notFound: () => { throw Object.assign(Error('notFound'), {notFound: true}); },
      };
      if (name === 'next-intl/server') return {getTranslations: async () => key => key};
      if (name === '@/lib/supabase/server') return {createClient: async () => db};
      if (name === '@/lib/social/read') return {readSocialPerson: async () => null};
      if (name === '@/lib/social/visibility') return {socialHandle: value => typeof value === 'string' ? value.trim() || null : null};
      if (name === '@/components/social/SocialHeader') return {default: 'social-header'};
      if (name === '@/components/social/ConnectionList') return {default: 'connection-list'};
      throw Error('Unexpected dependency ' + name);
    },
  });
  await assert.rejects(exports.default({params: Promise.resolve({handle: 'old_handle', list: 'followers'})}), error => {
    assert.equal(error.url, '/people/new_handle/followers');
    return true;
  });
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [{name: 'resolve_previous_handle', args: {p_handle: 'old_handle'}}]);
});
