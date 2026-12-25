// Round 102 / 109 frames for #1597. Drawer + PM rule: 1 and 20 waiting cards without React crash.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import os from 'node:os';

const repo = process.cwd();
const out = process.env.WAIT1597_OUT;
const engine = process.env.ONLY_ENGINE;
if (
  process.env.MFA_TEST_DISPOSABLE !== '1' ||
  !out ||
  !['chromium', 'firefox', 'webkit'].includes(engine) ||
  !path.isAbsolute(out)
) {
  throw Error('WAIT1597_OUT and ONLY_ENGINE=chromium|firefox|webkit with MFA_TEST_DISPOSABLE=1 required');
}
const memory = Number((await fs.readFile('/proc/meminfo', 'utf8')).match(/^MemAvailable:\s+(\d+)/m)[1]) * 1024;
if (memory < 4.25 * 1024 ** 3 || os.getPriority() !== 19) {
  throw Error('Resource gate');
}
if (process.env.MFA_SKIP_LOAD_GATE !== '1' && os.loadavg()[0] >= 1.2) {
  throw Error('Resource gate: load');
}
await fs.mkdir(out, { recursive: true });

const { build } = await import(path.join(repo, 'node_modules/esbuild/lib/main.js'));
const { compile } = await import(path.join(repo, 'node_modules/@tailwindcss/node/dist/index.mjs'));
const stub = {
  'next-intl': `import {createTranslator} from 'use-intl/core';export function useTranslations(namespace){return createTranslator({locale:window.__locale,messages:window.__messages,namespace});}`,
  'next/navigation': `export function useRouter(){return{push(){},refresh(){},prefetch(){}};}`,
  '@/lib/push/permission-view': `export function pushPermissionView(){return window.__push;}`,
  '@/lib/push/use-push-permission-view': `export function usePushPermissionView(){return window.__push;}`,
  '@/lib/posts/wait-stats-client': `export function subscribeWaitStats(){return()=>{};}export function currentWaitStats(){return window.__waitStats;}`,
  '@/lib/posts/wait-now-client': `export function subscribeNow(){return()=>{};}export function currentNow(){return Date.now();}`,
  '@/lib/posts/meal-wait-kind': `export function mealWaitKindFromPost(post){return post.photoUrl?'photo':'typed';}`,
  '@/lib/profile/hints': `export async function dismissHint(){}`,
  '@/components/ui/Button': `export const Button=({children,...p})=>React.createElement('button',p,children);`,
  '@/components/WaitTips': `export default function WaitTips(){return null;}`,
  '@/lib/supabase/client': `export function createClient(){return{auth:{getSession:async()=>({data:{session:null}})}}};`,
  '@/components/ui/Sheet': `export function Sheet({open,children,label}){return open?React.createElement('div',{'data-sheet':label},children):null;}`,
};
const entry = `import React from 'react';
import {createRoot} from 'react-dom/client';
import WaitExpectationLines from '${repo}/src/components/WaitExpectationLines.tsx';
import EstimateFeedbackRow from '${repo}/src/components/EstimateFeedbackRow.tsx';
import en from'${repo}/messages/en.json';
import ja from'${repo}/messages/ja.json';
const scene=new URLSearchParams(location.search);
const locale=scene.get('locale')??'en';
window.__locale=locale;
window.__messages=locale==='ja'?ja:en;
window.__push=scene.get('push')??'on';
window.__waitStats={photo:{kind:'photo',count:25,medianMs:60000,p90Ms:180000},typed:null,hintsSeen:[],mealCount:1};
const base={status:scene.get('status')??'processing',fail_reason:scene.get('fail')||null,created_at:new Date(Date.now()-120000).toISOString(),photoUrl:scene.get('typed')==='1'?null:'/x',slides:scene.get('typed')==='1'?[]:[{kind:'photo'}],needs_input:null,question:null};
const count=Math.min(20,Math.max(1,Number(scene.get('count')??'1')||1));
const posts=Array.from({length:count},(_,i)=>({...base,id:'11111111-1111-4111-8111-'+String(i).padStart(12,'0')}));
createRoot(document.getElementById('app')).render(
  scene.get('view')==='thumbs'
    ?<EstimateFeedbackRow postId={posts[0].id} modelCommentId='22222222-2222-4222-8222-222222222222' fingerprint='${'a'.repeat(32)}'/>
    :<div className="flex flex-col gap-4">{posts.map(p=><WaitExpectationLines key={p.id} postId={p.id} post={p}/>)}</div>
);`;
await build({
  absWorkingDir: repo,
  nodePaths: [repo + '/node_modules'],
  stdin: { contents: entry, resolveDir: repo, loader: 'jsx' },
  bundle: true,
  platform: 'browser',
  format: 'iife',
  outfile: out + '/fixture.js',
  define: { 'process.env.NODE_ENV': '"production"', 'process.env': '{}' },
  plugins: [
    {
      name: 'fixture',
      setup(api) {
        api.onResolve({ filter: /.*/ }, (args) => {
          if (Object.hasOwn(stub, args.path)) return { path: args.path, namespace: 'fixture' };
          const base = path.basename(args.path).replace(/\.tsx?$/, '');
          if (base === 'Button' && args.path.includes('components/ui'))
            return { path: '@/components/ui/Button', namespace: 'fixture' };
          return null;
        });
        api.onLoad({ filter: /.*/, namespace: 'fixture' }, (args) => ({
          contents: stub[args.path],
          loader: 'jsx',
          resolveDir: repo,
        }));
      },
    },
  ],
});
const css = await compile(await fs.readFile(repo + '/src/app/globals.css', 'utf8'), {
  base: repo + '/src/app',
  onDependency() {},
});
await fs.writeFile(
  out + '/fixture.css',
  css.build([
    'text-detail',
    'text-muted',
    'text-meta',
    'border-hairline',
    'bg-surface',
    'rounded-xl',
    'min-h-tap',
    'flex',
    'flex-col',
    'gap-1',
    'gap-2',
    'gap-4',
    'py-2',
    'px-3',
    'mt-2',
  ]),
);

if (process.env.WAIT1597_BUILD_ONLY === '1') process.exit(0);

const server = http.createServer(async (req, res) => {
  const name = req.url.split('?')[0];
  if (name === '/fixture.js' || name === '/fixture.css') {
    res.setHeader('Content-Type', name.endsWith('.css') ? 'text/css' : 'text/javascript');
    res.end(await fs.readFile(out + name));
  } else {
    res.setHeader('Content-Type', 'text/html');
    res.end(
      '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><div id="app" style="width:390px;margin:0 auto"></div><script>globalThis.process=globalThis.process||{env:{}};</script><script src="/fixture.js"></script>',
    );
  }
});
const port = await new Promise((resolve, reject) => {
  server.on('error', reject);
  server.listen(0, '127.0.0.1', () => resolve(server.address().port));
});

const playwright = await import(process.env.MFA_PLAYWRIGHT_MODULE ?? 'playwright');
const browserType =
  engine === 'webkit' ? playwright.webkit : engine === 'firefox' ? playwright.firefox : playwright.chromium;
const browser = await browserType.launch(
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
      : {},
);
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
const page = await context.newPage();
const pageErrors = [];
page.on('pageerror', (error) => pageErrors.push(error.message ?? String(error)));

const scenes = [
  { name: 'crash-1', query: 'count=1&push=on', expect: /Working out the nutrition|Usually about/i },
  { name: 'crash-20', query: 'count=20&push=on', expect: /Working out the nutrition|Usually about/i },
  {
    name: 'processing-en',
    query: 'count=1&push=unsupported',
    expect: /Usually about|updates here by itself/i,
  },
  { name: 'processing-ja', query: 'locale=ja&count=1&push=on', expect: /栄養/ },
  {
    name: 'busy-en',
    query: `fail=${encodeURIComponent('fdc: rate limited')}`,
    expect: /busy|database/i,
  },
  { name: 'thumbs-en', query: 'view=thumbs', expect: /Was this estimate right/i },
  { name: 'thumbs-ja', query: 'view=thumbs&locale=ja', expect: /推定/ },
  { name: 'typed-en', query: 'typed=1', expect: /Usually about|Working out/i },
];
const hashes = [];
for (const scene of scenes) {
  pageErrors.length = 0;
  await page.goto(`http://127.0.0.1:${port}/?${scene.query}`);
  await page.waitForTimeout(scene.name.startsWith('crash') ? 2500 : 400);
  const text = await page.evaluate(() => document.body.innerText.trim());
  assert.ok(text.length > 10, `empty screen for ${scene.name}`);
  assert.match(text, scene.expect, `unexpected copy for ${scene.name}: ${text.slice(0, 120)}`);
  const crashed = pageErrors.some(
    (message) =>
      /185|Maximum update depth|useSyncExternalStore/i.test(message) ||
      message.includes('Minified React error'),
  );
  assert.equal(crashed, false, `React crash on ${scene.name}: ${pageErrors.join('; ')}`);
  const shot = path.join(out, `${engine}-${scene.name}.png`);
  await page.screenshot({ path: shot });
  const bytes = await fs.readFile(shot);
  const hash = crypto.createHash('sha256').update(bytes).digest('hex');
  const dup = hashes.find((row) => row.hash === hash && row.name !== scene.name);
  assert.equal(dup, undefined, `screenshot ${scene.name} matches ${dup?.name}`);
  hashes.push({ name: scene.name, hash });
}

await fs.writeFile(
  path.join(out, `${engine}-checksums.json`),
  JSON.stringify({ engine, scenes: hashes }, null, 2),
);

await browser.close();
server.close();
assert.ok(scenes.length >= 8, 'captured Round 102 eight scenes');