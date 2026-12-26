// #1597 D1: screenshots from the real disposable app (seeded meals). No proof-card fixture.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const repo = process.cwd();
const out = process.env.WAIT1597_OUT;
const engine = process.env.ONLY_ENGINE;
const app = process.env.APP_URL;
const fixturePath = process.env.WAIT1597_FIXTURE;
const sessionFile = process.env.TEST_SESSION_FILE;

if (
  process.env.MFA_TEST_DISPOSABLE !== '1' ||
  !out ||
  !app ||
  !fixturePath ||
  !sessionFile ||
  !['chromium', 'firefox'].includes(engine) ||
  !path.isAbsolute(out) ||
  new URL(app).hostname !== '127.0.0.1'
) {
  throw Error(
    'Need MFA_TEST_DISPOSABLE=1, APP_URL loopback, WAIT1597_OUT abs, WAIT1597_FIXTURE, TEST_SESSION_FILE, ONLY_ENGINE=chromium|firefox',
  );
}
const memory = Number((await fs.readFile('/proc/meminfo', 'utf8')).match(/^MemAvailable:\s+(\d+)/m)[1]) * 1024;
if (memory < 4.25 * 1024 ** 3 || os.getPriority() !== 19) throw Error('Resource gate');
if (process.env.MFA_SKIP_LOAD_GATE !== '1' && os.loadavg()[0] >= 1.2) throw Error('Resource gate: load');

const fixture = JSON.parse(await fs.readFile(fixturePath, 'utf8'));
await fs.mkdir(out, { recursive: true });

const designRoot = '/home/opc/.openrig/shared-docs/rigs/myfoodai/state/design/round102';
for (const ref of ['r102-Reports-admin.png', 'r102-Phone-EN.png']) {
  try {
    await fs.copyFile(path.join(designRoot, ref), path.join(out, `reference-${ref}`));
  } catch {
    /* optional on builder */
  }
}

const playwright = await import(process.env.MFA_PLAYWRIGHT_MODULE ?? 'playwright');
const browserType = engine === 'firefox' ? playwright.firefox : playwright.chromium;
const launch =
  engine === 'chromium'
    ? {
        executablePath:
          process.env.TEST_CHROMIUM_EXECUTABLE ??
          '/home/opc/.cache/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-linux-arm64/chrome-headless-shell',
        args: ['--no-sandbox', '--renderer-process-limit=1'],
      }
    : engine === 'firefox'
      ? {
          executablePath:
            process.env.TEST_FIREFOX_EXECUTABLE ??
            '/home/opc/.cache/ms-playwright/firefox-1572/firefox/firefox',
        }
      : {};
const browser = await browserType.launch(launch);

async function contextWithSession(cookiesPath, locale, mobile = true) {
  const cookies = JSON.parse(await fs.readFile(cookiesPath, 'utf8'));
  const context = await browser.newContext({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 900 },
    hasTouch: mobile,
    locale: locale === 'ja' ? 'ja' : 'en-US',
  });
  await context.addCookies(
    cookies.map((c) => ({
      ...c,
      url: app,
    })),
  );
  return context;
}

async function installPushPrompt(context) {
  await context.addInitScript(() => {
    const mq = window.matchMedia.bind(window);
    window.matchMedia = (query) =>
      query === '(display-mode: standalone)'
        ? { matches: true, media: query, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent() { return true; } }
        : mq(query);
    Object.defineProperty(window.Notification, 'permission', { configurable: true, get: () => 'default' });
  });
}

async function shotLocator(page, locator, file, expectRe) {
  const pageErrors = [];
  page.on('pageerror', (err) => pageErrors.push(err.message ?? String(err)));
  await locator.waitFor({ timeout: 30_000 });
  if (expectRe) {
    const text = await locator.innerText();
    assert.match(text, expectRe, `unexpected copy in ${path.basename(file)}: ${text.slice(0, 140)}`);
  }
  await locator.screenshot({ path: file });
  const bytes = await fs.readFile(file);
  const hash = crypto.createHash('sha256').update(bytes).digest('hex');
  const crashed = pageErrors.some((m) => /185|Maximum update depth|Minified React error/i.test(m));
  assert.equal(crashed, false, `React crash: ${pageErrors.join('; ')}`);
  return hash;
}

const hashes = [];
const dupCheck = (name, hash) => {
  const dup = hashes.find((row) => row.hash === hash && row.name !== name);
  assert.equal(dup, undefined, `screenshot ${name} matches ${dup?.name}`);
  hashes.push({ name, hash });
};

// --- mobile EN home scenes ---
const mobileEn = await contextWithSession(sessionFile, 'en', true);
const pageEn = await mobileEn.newPage();
await pageEn.goto(`${app}/`, { waitUntil: 'networkidle' });
await pageEn.locator('[data-feed-client-ready]').waitFor({ timeout: 60_000 });

const homeScenes = [
  { name: 'home-working-en', postId: fixture.posts.working, expect: /Working out the nutrition/ },
  { name: 'home-blocked-en', postId: fixture.posts.blocked, expect: /busy|database/i },
  { name: 'home-longer-en', postId: fixture.posts.longer, expect: /Taking longer|longer than usual/i },
  { name: 'home-failed-en', postId: fixture.posts.failed, expect: /Try again|failed/i },
  { name: 'home-ready-en', postId: fixture.posts.ready, expect: /Was this estimate right/i },
  { name: 'home-typed-en', postId: fixture.posts.typed, expect: /Working out the nutrition/i },
];

for (const scene of homeScenes) {
  const card = pageEn.locator(`[data-desktop-post="${scene.postId}"]`);
  await card.scrollIntoViewIfNeeded();
  dupCheck(
    scene.name,
    await shotLocator(pageEn, card, path.join(out, `${engine}-${scene.name}.png`), scene.expect),
  );
}

const turnOnCtx = await contextWithSession(sessionFile, 'en', true);
await installPushPrompt(turnOnCtx);
const turnOnPage = await turnOnCtx.newPage();
await turnOnPage.goto(`${app}/`, { waitUntil: 'networkidle' });
await turnOnPage.locator('[data-feed-client-ready]').waitFor({ timeout: 60_000 });
const turnCard = turnOnPage.locator(`[data-desktop-post="${fixture.posts.turnOn}"]`);
await turnCard.scrollIntoViewIfNeeded();
dupCheck(
  'home-turn-on-en',
  await shotLocator(turnOnPage, turnCard, path.join(out, `${engine}-home-turn-on-en.png`), /Working out the nutrition/),
);
await turnOnCtx.close();

const tipSession = process.env.WAIT1597_TIP_SESSION ?? path.join(path.dirname(sessionFile), 'session-tip.json');
const tipCtx = await contextWithSession(tipSession, 'en', true);
const tipPage = await tipCtx.newPage();
await tipPage.goto(`${app}/`, { waitUntil: 'networkidle' });
await tipPage.locator('[data-feed-client-ready]').waitFor({ timeout: 60_000 });
const tipCard = tipPage.locator(`[data-desktop-post="${fixture.posts.tipOnly}"]`);
dupCheck(
  'home-tip-en',
  await shotLocator(tipPage, tipCard, path.join(out, `${engine}-home-tip-en.png`), /Working out the nutrition/),
);
await tipCtx.close();

// Meal page
await pageEn.goto(`${app}/posts/${fixture.posts.working}`, { waitUntil: 'networkidle' });
dupCheck(
  'meal-working-en',
  await shotLocator(pageEn, pageEn.locator('main'), path.join(out, `${engine}-meal-working-en.png`), /Working out the nutrition/),
);
await pageEn.goto(`${app}/posts/${fixture.posts.ready}`, { waitUntil: 'networkidle' });
dupCheck(
  'meal-ready-en',
  await shotLocator(pageEn, pageEn.locator('main'), path.join(out, `${engine}-meal-ready-en.png`), /Was this estimate right/),
);

// Thumbs-down reasons sheet + thanks bar
await pageEn.goto(`${app}/posts/${fixture.posts.ready}`, { waitUntil: 'networkidle' });
await pageEn.getByRole('button', { name: /Correct analysis/i }).click();
await pageEn.getByRole('dialog').waitFor();
dupCheck(
  'reasons-sheet-en',
  await shotLocator(pageEn, pageEn.getByRole('dialog'), path.join(out, `${engine}-reasons-sheet-en.png`), /Too slow|Skip/i),
);
await pageEn.keyboard.press('Escape');
await pageEn.getByRole('button', { name: /Accept analysis/i }).click();
await pageEn.getByRole('status').filter({ hasText: /Thanks|saved/i }).waitFor({ timeout: 10_000 });
dupCheck(
  'thanks-bar-en',
  await shotLocator(
    pageEn,
    pageEn.getByRole('status').filter({ hasText: /Thanks|saved/i }),
    path.join(out, `${engine}-thanks-bar-en.png`),
    /Thanks|saved/i,
  ),
);
await mobileEn.close();

// JA home processing
const mobileJa = await contextWithSession(sessionFile, 'ja', true);
const pageJa = await mobileJa.newPage();
await pageJa.goto(`${app}/ja`, { waitUntil: 'networkidle' });
await pageJa.locator('[data-feed-client-ready]').waitFor({ timeout: 60_000 });
const jaCard = pageJa.locator(`[data-desktop-post="${fixture.posts.working}"]`);
await jaCard.scrollIntoViewIfNeeded();
dupCheck(
  'home-working-ja',
  await shotLocator(pageJa, jaCard, path.join(out, `${engine}-home-working-ja.png`), /栄養|計算/),
);
await pageJa.goto(`${app}/ja/posts/${fixture.posts.ready}`, { waitUntil: 'networkidle' });
dupCheck(
  'meal-ready-ja',
  await shotLocator(pageJa, pageJa.locator('main'), path.join(out, `${engine}-meal-ready-ja.png`), /推定|見積/),
);
await mobileJa.close();

// Admin reports (desktop, English console copy)
const adminCtx = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'en-US' });
await adminCtx.addCookies(
  JSON.parse(await fs.readFile(sessionFile, 'utf8')).map((c) => ({ ...c, url: app })),
);
const adminPage = await adminCtx.newPage();
await adminPage.goto(`${app}/admin/reports`, { waitUntil: 'networkidle' });
dupCheck(
  'reports-admin-en',
  await shotLocator(adminPage, adminPage.locator('main'), path.join(out, `${engine}-reports-admin-en.png`), /Last 7 days/),
);
await adminCtx.close();

await fs.writeFile(path.join(out, `${engine}-checksums.json`), JSON.stringify({ engine, scenes: hashes }, null, 2));
await browser.close();
console.log(JSON.stringify({ engine, scenes: hashes.length, out }));