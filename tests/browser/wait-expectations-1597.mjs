// Round 102 / 109 frames for #1597. Disposable local fixture only.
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
  !['chromium', 'webkit'].includes(engine) ||
  !path.isAbsolute(out)
) {
  throw Error('WAIT1597_OUT and ONLY_ENGINE=chromium|webkit with MFA_TEST_DISPOSABLE=1 required');
}
const memory = Number((await fs.readFile('/proc/meminfo', 'utf8')).match(/^MemAvailable:\s+(\d+)/m)[1]) * 1024;
if (os.loadavg()[0] >= 1.2 || memory < 4.25 * 1024 ** 3 || os.getPriority() !== 19) {
  throw Error('Resource gate');
}
await fs.mkdir(out, { recursive: true });

const { build } = await import(path.join(repo, 'node_modules/esbuild/lib/main.js'));
const { compile } = await import(path.join(repo, 'node_modules/@tailwindcss/node/dist/index.mjs'));
const stub = {
  'next-intl': `import {createTranslator} from 'use-intl/core';export function useTranslations(namespace){return createTranslator({locale:window.__locale,messages:window.__messages,namespace});}`,
  'next/navigation': `export function useRouter(){return{push(){},refresh(){},prefetch(){}};}`,
  '@/lib/push/permission-view': `export function pushPermissionView(){return window.__push;}`,
  '@/lib/posts/wait-stats-client': `export function subscribeWaitStats(){return()=>{};}export function currentWaitStats(){return window.__waitStats;}`,
  '@/lib/profile/hints': `export async function dismissHint(){}`,
  '@/components/ui/Button': `export const Button='button';`,
  '@/components/ui/Sheet': `export function Sheet({open,children,label}){return open?React.createElement('div',{'data-sheet':label},children):null;}`,
};
const entry = `import React from 'react';import{createRoot}from'react-dom/client';import WaitExpectationLines from '${repo}/src/components/WaitExpectationLines.tsx';import ThumbsFeedback from '${repo}/src/components/ThumbsFeedback.tsx';import en from'${repo}/messages/en.json';import ja from'${repo}/messages/ja.json';const scene=new URLSearchParams(location.search),locale=scene.get('locale')??'en';window.__locale=locale;window.__messages=locale==='ja'?ja:en;window.__push=scene.get('push')??'on';window.__waitStats={photo:{kind:'photo',count:25,medianMs:60000,p90Ms:180000},typed:null,hintsSeen:[],mealCount:1};const post={id:'11111111-1111-4111-8111-111111111111',status:scene.get('status')??'processing',fail_reason:scene.get('fail')||null,created_at:new Date(Date.now()-120000).toISOString(),photoUrl:scene.get('typed')==='1'?null:'/x',slides:scene.get('typed')==='1'?[]:[{kind:'photo'}],needs_input:null,question:null};createRoot(document.getElementById('app')).render(scene.get('view')==='thumbs'?<ThumbsFeedback postId={post.id} modelCommentId='22222222-2222-4222-8222-222222222222' fingerprint='${'a'.repeat(32)}'/>:<WaitExpectationLines post={post}/>);`;
await build({
  absWorkingDir: repo,
  nodePaths: [repo + '/node_modules'],
  stdin: { contents: entry, resolveDir: repo, loader: 'jsx' },
  bundle: true,
  platform: 'browser',
  format: 'iife',
  outfile: out + '/fixture.js',
  define: { 'process.env.NODE_ENV': '"production"', 'React': 'window.React' },
  external: ['react', 'react-dom/client'],
  plugins: [
    {
      name: 'fixture',
      setup(api) {
        api.onResolve({ filter: /.*/ }, (args) =>
          Object.hasOwn(stub, args.path) ? { path: args.path, namespace: 'fixture' } : null,
        );
        api.onLoad({ filter: /.*/, namespace: 'fixture' }, (args) => ({
          contents: stub[args.path],
          loader: 'jsx',
          resolveDir: repo,
        }));
      },
    },
  ],
});
const css = await compile(await fs.readFile(repo + '/src/app/globals.css', 'utf8'), { base: repo + '/src/app', onDependency() {} });
await fs.writeFile(out + '/fixture.css', css.build(['text-detail', 'text-muted', 'text-meta', 'border-hairline', 'bg-surface', 'rounded-xl', 'min-h-tap', 'flex', 'flex-col', 'gap-1', 'gap-2', 'py-2', 'px-3', 'mt-2']));

if (process.env.WAIT1597_BUILD_ONLY === '1') process.exit(0);

const server = http.createServer(async (req, res) => {
  const name = req.url.split('?')[0];
  if (name === '/fixture.js' || name === '/fixture.css') {
    res.setHeader('Content-Type', name.endsWith('.css') ? 'text/css' : 'text/javascript');
    res.end(await fs.readFile(out + name));
  } else {
    res.setHeader('Content-Type', 'text/html');
    res.end(
      '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><div id="app" style="width:390px;margin:0 auto"></div><script src="https://unpkg.com/react@19/umd/react.production.min.js"></script><script src="https://unpkg.com/react-dom@19/umd/react-dom.production.min.js"></script><script src="/fixture.js"></script>',
    );
  }
});
await new Promise((resolve, reject) => {
  server.on('error', reject);
  server.listen(64553, '127.0.0.1', resolve);
});
const { chromium, webkit } = await import(process.env.MFA_PLAYWRIGHT_MODULE ?? '/tmp/mfa-f62-browser/node_modules/playwright/index.mjs');
const browser = await (engine === 'webkit' ? webkit : chromium).launch(
  engine === 'chromium'
    ? {
        executablePath:
          process.env.TEST_CHROMIUM_EXECUTABLE ??
          '/home/opc/.cache/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-linux-arm64/chrome-headless-shell',
        args: ['--no-sandbox', '--renderer-process-limit=1'],
      }
    : {},
);
const page = await (await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true })).newPage();
const scenes = [
  'processing-en',
  'processing-ja?locale=ja',
  'busy-en?fail=fdc:rate_limited',
  'thumbs-en?view=thumbs',
  'thumbs-ja?view=thumbs&locale=ja',
  'typed-en?typed=1',
];
for (const scene of scenes) {
  await page.goto('http://127.0.0.1:64553/?' + scene);
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(out, `${engine}-${scene.split('?')[0]}.png`) });
}
await browser.close();
server.close();
assert.ok(scenes.length >= 5, 'captured Round 102 subset');