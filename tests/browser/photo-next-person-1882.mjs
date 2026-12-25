// #1882: after a sign-out, the next person on the same browser never gets the first person's private photo.
// Needs the disposable stack and its built app (docs/testing.md). Run from the repository root:
//   MFA_PLAYWRIGHT_MODULE=<playwright/index.mjs> node tests/browser/photo-next-person-1882.mjs
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import sharp from 'sharp';
import {createClient} from '@supabase/supabase-js';
import {signInAsTestUser, signInTestClient} from '../../scripts/lib/session.mjs';

const app = process.env.APP_URL;
assert.equal(process.env.MFA_TEST_DISPOSABLE, '1', 'Disposable stack required');
for (const key of ['APP_URL', 'NEXT_PUBLIC_SUPABASE_URL']) assert.equal(new URL(process.env[key]).hostname, '127.0.0.1', `${key} must be loopback`);
const checked = result => { assert.ifError(result.error); return result.data; };
const {chromium} = await import(process.env.MFA_PLAYWRIGHT_MODULE ?? 'playwright');
const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SECRET_KEY, {auth: {persistSession: false}});
const {user: owner} = await signInTestClient(1);
const post = randomUUID(), media = randomUUID(), storagePath = `${owner.id}/${post}/0.jpg`;
const photo = `/api/media/feed/${owner.id}/${post}/${media}/sharp-v2-640.webp`;
const cookies = async which => (await signInAsTestUser(which)).split('; ').map(pair => { const at = pair.indexOf('='); return {name: pair.slice(0, at), value: pair.slice(at + 1), url: app}; });
const get = page => page.evaluate(async address => {
  performance.clearResourceTimings();
  const answer = await fetch(address), bytes = (await answer.arrayBuffer()).byteLength;
  await new Promise(done => setTimeout(done, 100));
  const [timing] = performance.getEntriesByName(new URL(address, location.href).href);
  return {status: answer.status, type: answer.headers.get('content-type'), bytes, fromServer: timing.transferSize > 0};
}, photo);
const report = [];
const browser = await chromium.launch({// Nothing may leave this machine. Not context.route(): it turns the browser's cache off, and that cache is what this checks.
  args: ['--no-sandbox', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'], ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ? {executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE} : {})});
try {
  checked(await admin.storage.from('media').upload(storagePath, await sharp({create: {width: 64, height: 64, channels: 3, background: {r: 200, g: 100, b: 50}}}).jpeg().toBuffer(), {contentType: 'image/jpeg'}));
  checked(await admin.from('posts').insert({id: post, user_id: owner.id, caption: 'Next person fixture', eaten_at: new Date().toISOString(), status: 'ready', visibility: 'only_me', analysis_initialized_at: new Date().toISOString()}));
  checked(await admin.from('post_media').insert({id: media, post_id: post, kind: 'photo', storage_path: storagePath, position: 0}));
  for (const serviceWorkers of ['block', 'allow']) {
    const context = await browser.newContext({viewport: {width: 1100, height: 900}, serviceWorkers, timezoneId: 'UTC'});
    context.setDefaultTimeout(20_000);
    const lang = [{name: 'lang', value: 'en', url: app}, {name: 'time-zone', value: 'UTC', url: app}];
    await context.addCookies([...await cookies(1), ...lang]);
    const page = await context.newPage();
    await page.goto(`${app}/profile`, {waitUntil: 'networkidle'});
    const worker = await page.evaluate(async wanted => {
      if (!wanted) return Boolean(navigator.serviceWorker?.controller);
      await navigator.serviceWorker.ready;
      for (let i = 0; i < 100 && !navigator.serviceWorker.controller; i++) await new Promise(done => setTimeout(done, 100));
      return Boolean(navigator.serviceWorker.controller);
    }, serviceWorkers === 'allow');
    assert.equal(worker, serviceWorkers === 'allow', 'the page has the service worker this run is about');
    const first = await get(page);
    assert.equal(first.status, 200, 'the owner sees the photo');assert.match(first.type, /^image\//);assert.ok(first.bytes > 0);
    const again = await get(page);
    assert.equal(again.bytes, first.bytes, 'the owner can open it again');
    if (serviceWorkers === 'block') assert.equal(again.fromServer, false, 'the browser kept its own copy, or this check proves nothing');

    await page.getByRole('button', {name: 'Sign out', exact: true}).click();
    await page.waitForURL(url => url.pathname !== '/profile');
    assert.equal((await context.cookies(app)).some(cookie => /auth-token/.test(cookie.name) && cookie.value), false, 'the first person is signed out');
    await context.addCookies(await cookies(2));
    await page.goto(`${app}/profile`, {waitUntil: 'networkidle'});
    const next = await get(page);
    report.push({serviceWorkers, first, again, next});
    await context.close();
  }
} finally {
  await browser.close();
  await admin.from('posts').delete().eq('id', post);
  await admin.storage.from('media').remove([storagePath, storagePath.replace(/\.jpg$/, '.sharp-v2-640.webp')]);
}
console.log(JSON.stringify(report));
for (const {serviceWorkers, next} of report) {
  assert.equal(next.status, 404, `service worker ${serviceWorkers}: the next person's request is refused by the server`);
  assert.doesNotMatch(next.type ?? '', /^image\//);
}
console.log('ok: the next person never gets the first person\'s photo');
