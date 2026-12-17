// #1848: while a photo's safety screening is pending, the poster's owner route
// serves their own photo (200); the public address refuses it (404) to a
// signed-out request and to another account. Fully migrated disposable stack.
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import sharp from 'sharp';
import {createClient} from '@supabase/supabase-js';
import {signInTestClient, signInAsTestUser} from '../../scripts/lib/session.mjs';
const checked = result => { assert.ifError(result.error); return result.data; };

test('a pending photo loads for its poster through the owner route and is refused at the public address to everyone else', async () => {
  assert.equal(process.env.MFA_TEST_DISPOSABLE, '1', 'Disposable stack required');
  for (const key of ['APP_URL', 'NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_DB_URL']) {
    assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(new URL(process.env[key]).hostname), key + ' must be loopback');
  }
  const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SECRET_KEY, {auth: {persistSession: false}});
  const {user: owner} = await signInTestClient(2);
  const {user: other} = await signInTestClient(1);
  assert.notEqual(owner.id, other.id);
  const ownerCookie = await signInAsTestUser(2), otherCookie = await signInAsTestUser(1);
  const post = randomUUID(), media = randomUUID(), secret = randomUUID().replaceAll('-', '').slice(0, 32);
  const storagePath = `${owner.id}/${post}/0.jpg`;
  // The owner route's source reader expects the stored original to be a JPEG.
  const bytes = await sharp({create: {width: 16, height: 16, channels: 3, background: {r: 200, g: 100, b: 50}}}).jpeg().toBuffer();
  let uploaded = false, inserted = false;
  try {
    checked(await admin.storage.from('media').upload(storagePath, bytes, {contentType: 'image/jpeg'}));
    uploaded = true;
    checked(await admin.from('posts').insert({id: post, user_id: owner.id, caption: 'Pending photo route fixture', eaten_at: new Date().toISOString(), status: 'processing', visibility: 'everyone', analysis_initialized_at: new Date().toISOString()}));
    inserted = true;
    checked(await admin.from('post_media').insert({id: media, post_id: post, storage_path: storagePath, kind: 'photo', position: 0, width: 16, height: 16, photo_secret: secret}));
    // The screening row starts pending with no recorded hash: the public rule refuses it.
    const screen = checked(await admin.from('post_photo_screens').select('verdict,source_sha256,released').eq('media_id', media).single());
    assert.equal(screen.verdict, 'pending'); assert.equal(screen.source_sha256, null); assert.equal(screen.released, false);

    const ownerRoute = `/api/media/feed/${owner.id}/${post}/${media}/sharp-v2-1080.webp`;
    const publicRoute = `/p/${media}_${secret}_v2_1080.webp`;
    const get = (path, cookie) => fetch(process.env.APP_URL + path, {headers: cookie ? {Cookie: cookie} : {}, redirect: 'manual', signal: AbortSignal.timeout(30000)});

    const poster = await get(ownerRoute, ownerCookie);
    assert.equal(poster.status, 200, 'poster owner route serves the pending photo');
    assert.match(poster.headers.get('content-type') ?? '', /^image\/webp/);
    assert.ok((await poster.arrayBuffer()).byteLength > 0);

    const signedOut = await get(publicRoute);
    assert.equal(signedOut.status, 404, 'public address refuses a pending photo to a signed-out request');
    await signedOut.arrayBuffer();
    const otherAccount = await get(publicRoute, otherCookie);
    assert.equal(otherAccount.status, 404, 'public address refuses a pending photo to another account');
    await otherAccount.arrayBuffer();
    const strangerOwnerRoute = await get(ownerRoute, otherCookie);
    assert.equal(strangerOwnerRoute.status, 404, 'owner route refuses another account');
    await strangerOwnerRoute.arrayBuffer();

    // Once screening is clean the public address serves the same photo.
    checked(await admin.from('post_photo_screens').update({verdict: 'none', source_sha256: createHash('sha256').update(bytes).digest('hex'), decided_at: new Date().toISOString()}).eq('media_id', media));
    const clean = await get(publicRoute);
    assert.equal(clean.status, 200, 'public address serves a clean photo');
    await clean.arrayBuffer();
  } finally {
    if (inserted) { await admin.from('posts').delete().eq('id', post); }
    if (uploaded) { await admin.storage.from('media').remove([storagePath]); }
  }
});
