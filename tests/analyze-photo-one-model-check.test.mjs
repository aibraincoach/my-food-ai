// #2043: a photo meal uses one scripted identify request; no second photo_check call.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createClient} from '@supabase/supabase-js';
import {withJobPhotos} from '../src/lib/pipeline/photo-loader.ts';

process.env.MODEL_API_BASE_URL = 'http://127.0.0.1:1/v1';
process.env.MODEL_API_KEY = 'offline-one-check';

const ownerId = '72150000-0000-4000-8000-000000000001';
const postId = '72150000-0000-4000-8000-000000000002';
const storagePath = `${ownerId}/${postId}/0.jpg`;
const samFixture = readFileSync(new URL('./fake-meta/fixtures/sam.sse', import.meta.url), 'utf8');
const eatenAt = '2026-12-01T12:00:00.000Z';

function fixtureSupabase(jpeg) {
  return createClient('https://supabase.fixture.invalid', 'fixture-key', {
    global: {
      fetch: async (input, init) => {
        const url = new URL(input instanceof Request ? input.url : String(input));
        const path = url.pathname;
        if (path.includes('/rest/v1/rpc/write_pending_names')) {
          return Response.json(null, {status: 200});
        }
        if (path.includes('/rest/v1/posts')) {
          if (url.search.includes('user_id%2Ccaption')) {
            return Response.json({
              user_id: ownerId,
              caption: null,
              eaten_at: eatenAt,
              author_locale: 'en',
            });
          }
          return Response.json({user_id: ownerId, created_at: eatenAt});
        }
        if (path.includes('/rest/v1/post_media')) {
          if (url.search.includes('offset')) return Response.json([]);
          return Response.json({storage_path: storagePath, width: 10, height: 10});
        }
        if (path.includes('/rest/v1/profiles')) {
          return Response.json({identify_provider: 'meta'});
        }
        if (path.includes('/storage/v1/object/media/')) {
          return new Response(jpeg, {status: 200, headers: {'content-type': 'image/jpeg', 'content-length': String(jpeg.byteLength)}});
        }
        return new Response(JSON.stringify({message: `unmocked ${path}`}), {status: 500});
      },
    },
  });
}

test('analyzePost on a photo meal records one identify model format and no photo_check', async () => {
  const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 0x01, 0x01, 0, 0, 0x01, 0, 0x01, 0, 0, 0xff, 0xd9]);
  const schemas = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.origin === 'http://127.0.0.1:1') {
      const body = JSON.parse(String(init?.body ?? '{}'));
      const name = body.text?.format?.name;
      if (name) schemas.push(name);
      if (body.model === 'sam-3.1') {
        return new Response(samFixture, {headers: {'content-type': 'text/event-stream'}});
      }
      assert.equal(name, 'identify', 'photo meals name food with the identify schema');
      return Response.json({
        status: 'completed',
        output: [{
          type: 'message',
          content: [{type: 'output_text', text: JSON.stringify({
            items: [{name: 'Soup', region_index: null, portion_text: '1 bowl', portion_grams: 200, confidence: 1, wine: null}],
            summary: 'Soup',
            needs_input: null,
            nutrition_label: false,
            photo_safety: 'none',
          })}],
        }],
        usage: {input_tokens: 1, output_tokens: 1},
      });
    }
    return originalFetch(input, init);
  };
  try {
    const {analyzePost} = await import('../src/lib/pipeline/analyze.ts');
    const {traceContext} = await import('../src/lib/trace/context.ts');
    const admin = fixtureSupabase(jpeg);
    await withJobPhotos(() => traceContext.run({postId, jobId: 'job', traceRows: []}, async () => {
      const named = await analyzePost(admin, postId, '', 'job');
      assert.equal(named.captionOnly[0]?.name, 'Soup');
    }));
    assert.deepEqual(schemas, ['identify'], 'one model request: identify only');
    assert.ok(!schemas.includes('photo_check'), 'no parallel photo_check request');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('admin failed-call counts no longer filter photo_check', () => {
  const code = readFileSync(new URL('../src/lib/admin/stats.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(code, /photo_check/);
});