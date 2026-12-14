import test from 'node:test';
import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';
import { getPostDetail } from '../src/lib/posts/items.ts';

test('getPostDetail signs only masks and uses stable sized photos and keeps shape', async () => {
  const owner = '11111111-1111-4111-8111-111111111111';
  const id = '22222222-2222-4222-8222-222222222222';
  const itemId = '55555555-5555-4555-8555-555555555555';
  const photoPath = `${owner}/${id}/0.jpg`;
  const maskPath = `${owner}/${id}/masks/${itemId}.png`;
  const signed = [];
  const db = createClient('https://fixture.invalid', 'offline', {
    global: {
      fetch: async (input, init) => {
        const u = new URL(input instanceof Request ? input.url : String(input));
        if (u.pathname.endsWith('/posts') && !u.searchParams.has('id')) return Response.json([]);
        if (u.pathname.endsWith('/posts')) {
          return Response.json({
            id, user_id: owner, caption: 'Meal', status: 'ready', eaten_at: '2026-11-04T01:00:00Z',
            created_at: '2026-11-04T01:00:00Z', needs_input: null,
          });
        }
        if (u.pathname.endsWith('/post_media')) {
          return Response.json([{ id: '33333333-3333-4333-8333-333333333333', post_id: id, kind: 'photo', storage_path: photoPath, not_eaten: false, width: 100, height: 100 }]);
        }
        if (u.pathname.includes('/current_post_items')) {
          return Response.json([{ id: itemId, name: 'Rice', portion_text: null, portion_grams: 100, box: null, mask_path: maskPath, source: 'model', supersedes: null, not_eaten_grams: null }]);
        }
        if (u.pathname.endsWith('/item_nutrition')) {
          return Response.json([{ post_item_id: itemId, calories: 100, protein_g: 2, carbs_g: 20, fat_g: 1, fibre_g: null, sugar_g: null, sodium_mg: null, micronutrients: [], source_ref: '1' }]);
        }
        if (u.pathname.endsWith('/rpc/feedback_revision')) return Response.json({ modelCommentId: 'c1', fingerprint: 'fp' });
        if (u.pathname.endsWith('/saved_meals')) return Response.json(null);
        if (u.pathname.endsWith('/object/sign/media')) {
          const paths = JSON.parse(init.body).paths;
          signed.push(paths);
          return Response.json(paths.map(path => ({ path, signedURL: `/signed/${path}` })));
        }
        return Response.json([]);
      },
    },
  });
  db.auth.getSession=async()=>({data:{session:{user:{id:owner},access_token:'h.'+Buffer.from(JSON.stringify({sub:owner})).toString('base64url')+'.s'}},error:null});
  const detail = await getPostDetail(db, id);
  assert.equal(detail?.post.id, id);
  assert.equal(detail?.items.length, 1);
  assert.match(detail?.items[0].maskUrl ?? '', /masks/);
  assert.equal(signed.length, 1);
  assert.deepEqual(signed[0].sort(), [maskPath]);
});

test('the owner can inspect every photo and identify the failed attachment while answering a question', async () => {
  const owner = '11111111-1111-4111-8111-111111111111';
  const id = '22222222-2222-4222-8222-222222222222';
  const first = '33333333-3333-4333-8333-333333333333';
  const failed = '44444444-4444-4444-8444-444444444444';
  const db = createClient('https://fixture.invalid', 'offline', {
    global: {
      fetch: async input => {
        const path = new URL(input instanceof Request ? input.url : String(input)).pathname;
        if (path.endsWith('/posts')) return Response.json({
          id, user_id: owner, visibility: 'everyone', caption: 'Meal', status: 'needs_input',
          eaten_at: '2026-11-04T01:00:00Z', created_at: '2026-11-04T01:00:00Z', needs_input: {question: 'Which food?'},
        });
        if (path.endsWith('/post_media')) return Response.json([first,failed].map(media => ({
          id: media, kind: 'photo', width: 100, height: 100, photo_secret: 'a'.repeat(32),
          attachment_analysis_failed: media === failed,
        })));
        return Response.json([]);
      },
    },
  });
  const {getPostDetailCore} = await import('../src/lib/posts/items.ts');
  const detail = await getPostDetailCore(db, id, 'UTC', undefined, owner);
  assert.equal(detail.card, null);
  assert.deepEqual(detail.slides.map(slide => [slide.id, slide.attachmentAnalysisFailed]), [[first,false],[failed,true]]);
  for (const slide of detail.slides) assert.match(slide.url, /^\/api\/media\/feed\//);
});
