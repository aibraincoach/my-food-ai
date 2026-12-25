// #2002: a meal photo stays with the person who picked it when someone else signs in on the same open page.
// photo-owner-race.mjs covers a sign-in at the very instant of a send, against the real server.
// Needs the disposable stack and its built app (docs/testing.md). No photo reaches the backend: every send is answered 503 here.
//   ONLY_ENGINE=chromium|firefox MFA_PLAYWRIGHT_MODULE=<playwright/index.mjs> node tests/browser/upload-owner-switch-2002.mjs
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {signInAsTestUser, signInTestClient} from '../../scripts/lib/session.mjs';

const app = process.env.APP_URL, engine = process.env.ONLY_ENGINE ?? 'chromium';
assert.equal(process.env.MFA_TEST_DISPOSABLE, '1', 'Disposable stack required');
for (const key of ['APP_URL', 'NEXT_PUBLIC_SUPABASE_URL']) assert.equal(new URL(process.env[key]).hostname, '127.0.0.1', `${key} must be loopback`);
const playwright = await import(process.env.MFA_PLAYWRIGHT_MODULE ?? 'playwright');
const people = {}, ids = {};
for (const [name, slot] of [['A', 1], ['B', 2]]) {
  ids[name] = (await signInTestClient(slot)).user.id;
  people[name] = (await signInAsTestUser(slot)).split('; ').map(pair => { const at = pair.indexOf('='); return {name: pair.slice(0, at), value: pair.slice(at + 1), url: app}; });
}
const image = await readFile(new URL('../fixtures/storage-photo.jpg', import.meta.url));
const browser = await playwright[engine].launch({args: engine === 'chromium' ? ['--no-sandbox'] : [], ...(process.env.TEST_BROWSER_EXECUTABLE ? {executablePath: process.env.TEST_BROWSER_EXECUTABLE} : {})});
const report = [];
try {
  // 'heard': the page comes back to the front and re-reads the sign-in. 'unheard': two windows side by side, nothing tells it.
  for (const news of ['heard', 'unheard']) {
    const context = await browser.newContext({viewport: {width: 390, height: 844}, serviceWorkers: 'block', timezoneId: 'UTC'});
    let who = 'A'; const sends = [];
    const signIn = async name => { await context.addCookies([...people[name], {name: 'lang', value: 'en', url: app}, {name: 'time-zone', value: 'UTC', url: app}]); who = name; };
    await signIn('A');
    await context.route(url => url.pathname.startsWith('/api/posts'), async route => {
      if (route.request().method() === 'GET') return route.continue();
      sends.push({who, names: route.request().headers()['x-signed-in-as'], body: route.request().postData() ?? ''}); await route.fulfill({status: 503, body: '{}'});
    });
    const page = await context.newPage(); page.setDefaultTimeout(15_000);
    const caption = page.getByRole('textbox', {name: 'Caption', exact: true}), photos = page.locator('img[src^="blob:"]');
    const openSheet = async () => { await page.getByRole('button', {name: 'Post a meal', exact: true}).click(); await page.getByRole('button', {name: 'Camera', exact: true}).click(); await caption.waitFor(); };
    const refocus = () => page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')));
    const rows = () => page.evaluate(() => new Promise((resolve, reject) => { const ask = indexedDB.open('mfa-uploads'); ask.onerror = () => reject(ask.error); ask.onsuccess = () => { const db = ask.result, get = db.transaction('drafts').objectStore('drafts').getAll(); get.onsuccess = () => { db.close(); resolve(get.result.map(({ownerId, caption, posted}) => ({ownerId, caption, posted}))); }; }; }));
    const until = async (check, what) => { for (let i = 0; i < 100; i++) { if (await check()) return; await page.waitForTimeout(100); } assert.fail(what); };

    await page.goto(app, {waitUntil: 'load'}); await openSheet();
    await page.locator('input[type=file]:not([capture])').first().setInputFiles({name: 'meal.jpg', mimeType: 'image/jpeg', buffer: image});
    await photos.first().waitFor(); await caption.fill('Meal of A'); await caption.blur();
    await until(async () => (await rows()).some(row => row.caption === 'Meal of A'), 'A\'s draft is stored');
    assert.equal((await rows())[0].ownerId, ids.A);

    await signIn('B');
    if (news === 'heard') await refocus();
    // The page may notice at its next send and close the sheet by itself; if it hasn't, pressing Post must do it.
    else await page.getByRole('button', {name: 'Post', exact: true}).click({timeout: 3000}).catch(async error => { if (await caption.isVisible()) throw error; });
    await caption.waitFor({state: 'hidden'});
    await openSheet();
    assert.equal(await caption.inputValue(), '', 'B sees none of A\'s words'); assert.equal(await photos.count(), 0, 'B sees none of A\'s photos');
    await page.waitForTimeout(3000);
    // A send that was already leaving can still pick up B's sign-in. It names A, so the server refuses it (photo-owner-http.test.mjs).
    assert.deepEqual(sends.filter(send => send.names !== ids.A), [], 'every send names A, whoever is signed in');
    assert.deepEqual(await rows(), [{ownerId: ids.A, caption: 'Meal of A', posted: false}], 'A\'s draft is untouched');
    assert.equal(await page.getByText(/couldn.t tell who/i).count(), 0, 'nobody is told their photo went');
    await page.keyboard.press('Escape'); await caption.waitFor({state: 'hidden'});

    await signIn('A'); await refocus(); await page.waitForTimeout(500);
    await openSheet(); await photos.first().waitFor(); assert.equal(await caption.inputValue(), 'Meal of A', 'A gets the draft back');
    const before = sends.length; await page.getByRole('button', {name: 'Post', exact: true}).click();
    await until(() => sends.slice(before).some(send => send.who === 'A' && send.body.includes('Meal of A')), 'A can post it');
    await page.waitForURL(url => url.searchParams.get('view') === 'mine'); // Posting takes A to their own meals. A page load that cuts this short is itself cut short by the app's.
    report.push({engine, news, version: browser.version(), sendsAsA: sends.length});

    // Nothing stored from here on.
    await page.evaluate(() => new Promise(done => { const ask = indexedDB.open('mfa-uploads'); ask.onsuccess = () => { const db = ask.result, tx = db.transaction([...db.objectStoreNames], 'readwrite'); for (const name of db.objectStoreNames) tx.objectStore(name).clear(); tx.oncomplete = () => { db.close(); done(); }; }; }));
    // Words alone: nothing of the meal is stored yet when B signs in, so only the sheet knows who typed them.
    await page.goto(app, {waitUntil: 'load'}); await openSheet();
    await page.locator('input[type=file]:not([capture])').first().setInputFiles({name: 'meal.jpg', mimeType: 'image/jpeg', buffer: image});
    await photos.first().waitFor(); await page.getByRole('button', {name: 'Remove photo', exact: false}).first().click(); await photos.first().waitFor({state: 'detached'});
    await caption.fill('Words of A'); const typedFrom = sends.length;
    await signIn('B'); await page.getByRole('button', {name: 'Post', exact: true}).click(); await caption.waitFor({state: 'hidden'}); await page.waitForTimeout(1500);
    assert.ok(!sends.slice(typedFrom).some(send => send.body.includes('Words of A')), 'A\'s words are not sent'); assert.ok(!(await rows()).some(row => row.caption === 'Words of A'), 'nor kept as B\'s');
    await signIn('A');

    // Offline, a photo still knows whose it is.
    await page.goto(app, {waitUntil: 'load'}); await openSheet(); await context.setOffline(true);
    await page.locator('input[type=file]:not([capture])').first().setInputFiles({name: 'meal.jpg', mimeType: 'image/jpeg', buffer: image});
    await until(async () => (await rows()).some(row => row.ownerId === ids.A), 'an offline photo is stored under A');
    await context.close();
  }
} finally { await browser.close(); }
console.log(JSON.stringify(report));
console.log(`ok: ${engine}: A's photo is never shown to or sent as B, and A gets it back`);
