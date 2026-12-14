// #1772: a + tap before hydration is remembered and replayed once; after
// NavigationControls mounts, taps go to React alone.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {EARLY_PLUS_SCRIPT,EARLY_PLUS_MAX_MS,takeEarlyPlusTap} from '../src/lib/ui/early-plus.ts';

function page(){
  const listeners=[];const window={};
  const document={addEventListener:(type,fn,capture)=>listeners.push({type,fn,capture})};
  const clock={now:1000};
  vm.runInNewContext(EARLY_PLUS_SCRIPT,{window,document,performance:{now:()=>clock.now}});
  const click=onPlus=>{const event={target:{closest:selector=>onPlus&&selector==='#post-menu-toggle'?{}:null},prevented:false,stopped:false,preventDefault(){this.prevented=true;},stopPropagation(){this.stopped=true;}};
    for(const l of listeners)if(l.type==='click')l.fn(event);return event;};
  return {window,listeners,click,clock};
}
test('the early script listens for clicks in the capture phase',()=>{
  const {listeners}=page();assert.equal(listeners.length,1);assert.equal(listeners[0].type,'click');assert.equal(listeners[0].capture,true);
});
test('a + tap before hydration is queued and stopped, so it is handled exactly once',()=>{
  const p=page();const tap=p.click(true);
  assert.equal(tap.prevented,true);assert.equal(tap.stopped,true);
  assert.equal(takeEarlyPlusTap(p.window,1000+EARLY_PLUS_MAX_MS),true,'mount opens the menu for it');
  assert.equal(takeEarlyPlusTap(p.window,1000+EARLY_PLUS_MAX_MS),false,'only once');
});
test('other taps before hydration are left alone',()=>{
  const p=page();const tap=p.click(false);assert.equal(tap.prevented,false);assert.equal(tap.stopped,false);assert.equal(takeEarlyPlusTap(p.window,1000),false);
});
test('after mount, + taps go to React alone',()=>{
  const p=page();assert.equal(takeEarlyPlusTap(p.window),false);
  const tap=p.click(true);assert.equal(tap.prevented,false);assert.equal(tap.stopped,false);assert.equal(takeEarlyPlusTap(p.window),false);
});
test('wiring: the script is the first thing in <body>; NavigationControls replays a queued tap as open, never a toggle',()=>{
  const layout=readFileSync('src/app/layout.tsx','utf8');
  assert.match(layout,/<body[^>]*>\s*<script dangerouslySetInnerHTML=\{\{__html:EARLY_PLUS_SCRIPT\}\}\/>/);
  const nav=readFileSync('src/components/NavigationControls.tsx','utf8');
  assert.match(nav,/const open=\(\)=>setMenuOpen\(true\);\s*window\.addEventListener\(EARLY_PLUS_EVENT,open\);\s*if\(takeEarlyPlusTap\(\)\)window\.dispatchEvent\(new Event\(EARLY_PLUS_EVENT\)\);/);
  assert.match(readFileSync('src/components/BottomBar.tsx','utf8'),/id="post-menu-toggle"/,'the selector the script watches');
});
test('a tap older than the limit when the app mounts is dropped (reviewer 4890c1b4)',()=>{
  assert.equal(EARLY_PLUS_MAX_MS,5000);
  const p=page();p.click(true);assert.equal(takeEarlyPlusTap(p.window,1000+EARLY_PLUS_MAX_MS+1),false);
  const q=page();q.click(true);assert.equal(takeEarlyPlusTap(q.window,1000+EARLY_PLUS_MAX_MS),true,'at the limit it still opens');
});
