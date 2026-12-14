// #1772: a + tap before hydration is remembered and replayed once; after
// NavigationControls mounts, taps go to React alone.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {EARLY_PLUS_SCRIPT,takeEarlyPlusTap} from '../src/lib/ui/early-plus.ts';

function page(){
  const listeners=[];const window={};
  const document={addEventListener:(type,fn,capture)=>listeners.push({type,fn,capture})};
  vm.runInNewContext(EARLY_PLUS_SCRIPT,{window,document});
  const click=onPlus=>{const event={target:{closest:selector=>onPlus&&selector==='#post-menu-toggle'?{}:null},prevented:false,stopped:false,preventDefault(){this.prevented=true;},stopPropagation(){this.stopped=true;}};
    for(const l of listeners)if(l.type==='click')l.fn(event);return event;};
  return {window,listeners,click};
}
test('the early script listens for clicks in the capture phase',()=>{
  const {listeners}=page();assert.equal(listeners.length,1);assert.equal(listeners[0].type,'click');assert.equal(listeners[0].capture,true);
});
test('a + tap before hydration is queued and stopped, so it is handled exactly once',()=>{
  const p=page();const tap=p.click(true);
  assert.equal(tap.prevented,true);assert.equal(tap.stopped,true);
  assert.equal(takeEarlyPlusTap(p.window),true,'mount opens the menu for it');
  assert.equal(takeEarlyPlusTap(p.window),false,'only once');
});
test('other taps before hydration are left alone',()=>{
  const p=page();const tap=p.click(false);assert.equal(tap.prevented,false);assert.equal(tap.stopped,false);assert.equal(takeEarlyPlusTap(p.window),false);
});
test('after mount, + taps go to React alone',()=>{
  const p=page();assert.equal(takeEarlyPlusTap(p.window),false);
  const tap=p.click(true);assert.equal(tap.prevented,false);assert.equal(tap.stopped,false);assert.equal(takeEarlyPlusTap(p.window),false);
});
test('wiring: the script is the first thing in <body>; NavigationControls replays a queued tap as open, never a toggle',()=>{
  const layout=readFileSync('src/app/layout.tsx','utf8');
  assert.match(layout,/<body[^>]*>\s*<script dangerouslySetInnerHTML=\{\{__html:EARLY_PLUS_SCRIPT\}\}\/>/);
  const nav=readFileSync('src/components/NavigationControls.tsx','utf8');
  assert.match(nav,/useEffect\(\(\)=>\{if\(takeEarlyPlusTap\(\)\)setMenuOpen\(true\);\},\[\]\);/);
  assert.match(readFileSync('src/components/BottomBar.tsx','utf8'),/id="post-menu-toggle"/,'the selector the script watches');
});
