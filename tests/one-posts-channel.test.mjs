// node --test tests/one-posts-channel.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';

// #1095: the tab's one channel (PostReadinessListener) announces every change to the owner's posts as post-readiness.
// Cards and upload cards open no posts channel; standalone detail has one scoped refresh owner. Feed's feed-inserts channel stays: it is per
// tab, not per post, and carries its own reconnect catch-up (#1096).
const read=name=>readFileSync(new URL(`../src/components/${name}.tsx`,import.meta.url),'utf8');
test('posts channels belong only to the tab listener, feed and scoped detail refresh owner',()=>{
  const owners=readdirSync(new URL('../src/components/',import.meta.url)).filter(file=>file.endsWith('.tsx'))
    .filter(file=>/\.channel\([^)]*\)\s*\.on\(\s*["']postgres_changes["'],\s*\{[^}]*table:\s*["']posts["']/s.test(read(file.slice(0,-4))))
    .sort();
  assert.deepEqual(owners,['DetailRefreshOwner.tsx','Feed.tsx','PostReadinessListener.tsx']);
  assert.equal([...read('Feed').matchAll(/\.channel\(/g)].length,1,'Feed keeps only feed-inserts');
});
test('the card, the upload card and the meal page listen for this post\'s post-readiness',()=>{
  for(const name of ['RealtimePost','DetailRefreshOwner'])assert.match(read(name),/addEventListener\(["']post-readiness["'],\s*changed\)/,name);
  const feed=read('Feed');const card=feed.slice(feed.indexOf('function UploadHydratedCard('));
  assert.match(card.slice(0,card.indexOf('\n}\n')),/addEventListener\('post-readiness',changed\)/);
});
test('a deletion reaches the meal page by post-deleted in this tab and by a read on return (#1095)',()=>{
  const owner=read('DetailRefreshOwner');
  assert.doesNotMatch(read('OutlineOverlay'),/onTabReturn|createClient|['\"]post-readiness['\"]|['\"]post-deleted['\"]/,'the overlay has no readiness reader');
  assert.match(owner,/addEventListener\('post-deleted',deleted\)/);
  assert.match(owner,/detail\?\.id===postId\)router\.replace\('\/'\)/,'only this meal deletion navigates away');
  assert.match(owner,/const stopReturn=onTabReturn\(\(\)=>router\.refresh\(\)\)/,'return refreshes the server snapshot');
  assert.match(read('NeedsInputStrip'),/if\(response\.ok\)\{remove\(post\.id\);if\(post\.held\)window\.dispatchEvent\(new CustomEvent\('post-deleted',\{detail:\{id:post\.id\}\}\)\);\}/);
});
