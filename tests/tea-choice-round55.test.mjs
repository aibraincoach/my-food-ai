import * as daySummary from '../src/lib/intake/day-summary.ts';
import * as drinkReferences from '../src/lib/intake/drink-references.ts';
import * as cancellationModule from '../src/lib/cancellation.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {createTranslator} from 'next-intl';
import * as format from '../src/i18n/format.ts';
import * as intake from '../src/lib/intake/intake.ts';
import * as tea from '../src/lib/intake/tea-references.ts';
import * as lastTea from '../src/lib/intake/last-tea.ts';
// This device's storage, for the remembered tea (PM 23:00Z).
const store=new Map();
// The account the app reports as signed in on this device.
let account='user-a';const accountA='user-a',accountB='user-b';
Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:k=>store.has(k)?store.get(k):null,setItem:(k,v)=>{store.set(k,String(v));},removeItem:k=>{store.delete(k);}}});

const jsx=(type,props)=>({type,props});
function component(file,locale,dependencies={},states={},sets=[]) {
 const messages=JSON.parse(fs.readFileSync(new URL('../messages/'+locale+'.json',import.meta.url),'utf8'));
 let cursor=0;
 const modules={
  react:{useEffect(){},useRef:value=>({current:value}),useSyncExternalStore:()=>390,useState:value=>{const index=cursor++;return[index in states?states[index]:typeof value==='function'?value():value,next=>{sets.push([index,next]);}]}},
  'react/jsx-runtime':{jsx,jsxs:jsx,Fragment:'fragment'},
  'next-intl':{useLocale:()=>locale,useTranslations:namespace=>createTranslator({locale,messages,namespace})},
  '@/i18n/format':format,
  '@/lib/intake/intake':intake,
  '@/lib/intake/day-summary':daySummary,
  '@/lib/intake/drink-references':drinkReferences,
  '@/components/ui/Icon':{Icon:'icon'},
  ...dependencies,
 };
 const source=process.env.MFA_CAFFEINE_SOURCE_ROOT?process.env.MFA_CAFFEINE_SOURCE_ROOT+'/'+file:new URL('../'+file,import.meta.url);
 const exports={};
 vm.runInNewContext(ts.transpileModule(fs.readFileSync(source,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText,{exports,require:name=>{if(name==='@/lib/cancellation')return cancellationModule;assert.ok(name in modules,name);return modules[name]}});
 return props=>{cursor=0;return exports.default(props)};
}
function textLeaves(node) {
 if(node===null||node===undefined||typeof node==='boolean')return[];
 if(typeof node==='string'||typeof node==='number')return[String(node)];
 if(Array.isArray(node))return node.flatMap(textLeaves);
 return textLeaves(node.props?.children);
}


// IntakeSheet's useState positions, read from its source by state name, so
// adding or reordering state can't silently point a test at the wrong one.
const sheetSource=fs.readFileSync(process.env.MFA_CAFFEINE_SOURCE_ROOT?process.env.MFA_CAFFEINE_SOURCE_ROOT+'/src/components/IntakeSheet.tsx':new URL('../src/components/IntakeSheet.tsx',import.meta.url),'utf8');
const S=Object.fromEntries([...sheetSource.matchAll(/const \[(\w+),\s*set\w+\]\s*=\s*useState/g)].map((m,i)=>[m[1],i]));
test('every IntakeSheet useState is a named [value,setter] pair, so positions by name are exact',()=>{
 assert.equal(Object.keys(S).length,sheetSource.match(/useState(<[^>]*>)?\(/g).length);
 for(const name of ['error','teaId','sizeTile','teaMl','teaPosting'])assert.ok(name in S,name);
});
const dependencies={
 '@/i18n/display-error':{DisplayError:Error},
 '@/i18n/failure-messages':{useFailureMessages:()=>key=>key},
 '@/lib/posts/capture-failure':{CaptureFailureError:Error,captureFailureText:()=>''},
 '@/components/ui/Sheet':{Sheet:'sheet'},'@/components/ui/Field':{Field:'field'},'@/components/ui/Button':{Button:'button'},
 '@/lib/posts/upload-manager':{uploadManager:{}},'@/lib/intake/tea-references':tea,'@/lib/intake/last-tea':lastTea,'@/lib/posts/media-session':{activeMediaUserId:()=>account},
 '@/components/VoiceButton':{default:'voice',useVoiceActivity:()=>({active:false,activeRef:{current:false},onActiveChange(){}})},
};
const TEA=intake.DRINK_TILES.findIndex(tile=>tile.id==='tea-black');
test('the drink tiles include black tea, the tile the tea panel opens from',()=>{assert.ok(TEA>=0);});
function nodes(node,out=[]){if(!node||typeof node!=='object')return out;if(Array.isArray(node)){node.forEach(n=>nodes(n,out));return out;}out.push(node);nodes(node.props?.children,out);return out;}
const text=node=>textLeaves(node).join('');
function panel(locale,states,sets){
 const render=component('src/components/IntakeSheet.tsx',locale,dependencies,{[S.sizeTile]:TEA,...states},sets);
 return nodes(render({embedded:true}));
}
for(const locale of ['en','ja']){
 const m=JSON.parse(fs.readFileSync(new URL('../messages/'+locale+'.json',import.meta.url),'utf8'));
 const caffeine=amount=>m.card.caffeineDetail.replace('{amount}',String(amount));
 test(locale+': three tea chips, one pressed, each at least the tap height',()=>{
  for(const id of Object.keys(tea.TEA_REFERENCES)){
   const all=panel(locale,{[S.teaId]:id});
   const group=all.find(n=>n.props?.['aria-label']===m.postMenu.chooseTea);
   const chips=nodes(group).filter(n=>n.type==='button');
   assert.deepEqual(chips.map(text),Object.values(tea.TEA_REFERENCES).map(r=>m.postMenu[r.messageKey]));
   assert.deepEqual(chips.filter(c=>c.props['aria-pressed']).map(text),[m.postMenu[tea.TEA_REFERENCES[id].messageKey]]);
   for(const chip of chips){assert.match(chip.props.className,/min-h-tap/);assert.match(chip.props.className,/aria-pressed:bg-field/);assert.match(chip.props.className,/aria-pressed:font-semibold/);}
  }
 });
 for(const id of Object.keys(tea.TEA_REFERENCES))for(const size of intake.TILE_SIZES[TEA])test(`${locale}: ${id} at ${size.ml} ml previews round(teaCaffeine) and the USDA source`,()=>{
  const all=panel(locale,{[S.teaId]:id,[S.teaMl]:size.ml});
  const leaves=all.flatMap(n=>typeof n.props?.children==='string'?[n.props.children]:[]);
  assert.ok(leaves.includes(caffeine(Math.round(tea.teaCaffeine(id,size.ml)))),leaves.join('|'));
  assert.ok(leaves.includes(m.card.sourceLead.replace('{sources}',m.card.sourceUsda)));
  const sizes=nodes(all.find(n=>n.props?.['aria-label']===m.postMenu.drinkSizes.replace('{name}',m.postMenu.drinkTea))).filter(n=>n.type==='button');
  assert.equal(sizes.filter(b=>b.props['aria-pressed']).length,1);
  assert.ok(text(sizes.find(b=>b.props['aria-pressed'])).includes(String(size.ml)));
  const tile=all.find(n=>n.type==='button'&&String(n.props['aria-label']??'').includes(m.postMenu.drinkTea));
  assert.ok(text(tile).includes(m.postMenu[tea.TEA_REFERENCES[id].messageKey])&&text(tile).includes(String(size.ml)),'tile shows the chosen tea and size');
 });
 test(locale+': board numbers: Black 240 = 48, Green 240 = 29 (formula); Oolong 350 = 56',()=>{
  assert.equal(Math.round(tea.teaCaffeine('tea-black',240)),48);assert.equal(Math.round(tea.teaCaffeine('tea-green',240)),29);assert.equal(Math.round(tea.teaCaffeine('tea-oolong',350)),56);
 });
 test(locale+': posting shows the drawn mark and disables the panel',()=>{
  const all=panel(locale,{[S.teaId]:'tea-green',[S.teaPosting]:true});
  const post=all.find(n=>n.type==='button'&&n.props['aria-busy']);
  assert.equal(text(post),'…');assert.equal(post.props.disabled,true);
  assert.equal(post.props['aria-label'],m.postMenu.posting,'the drawn mark has a spoken name');
  for(const chip of all.filter(n=>n.type==='button'&&'aria-pressed' in n.props))assert.equal(chip.props.disabled,true);
 });
 test(locale+': choosing another tea or size clears a stale drink error',()=>{
  const sets=[];
  const all=panel(locale,{[S.error]:m.postMenu.drinkSaveFailed,[S.teaId]:'tea-black'},sets);
  const chip=all.find(n=>n.type==='button'&&'aria-pressed' in n.props&&text(n)===m.postMenu.teaGreen);
  chip.props.onClick();
  assert.deepEqual(sets.filter(([index])=>index===S.error),[[S.error,'']],'tea chip clears the error');
  sets.length=0;
  const sizes=nodes(all.find(n=>n.props?.['aria-label']===m.postMenu.drinkSizes.replace('{name}',m.postMenu.drinkTea))).filter(n=>n.type==='button');
  sizes[0].props.onClick();
  assert.deepEqual(sets.filter(([index])=>index===S.error),[[S.error,'']],'size clears the error');
 });
 test(locale+': a failed post keeps the chosen tea and size and shows the drink error in the panel',()=>{
  const all=panel(locale,{[S.error]:m.postMenu.drinkSaveFailed,[S.errorFromTea]:true,[S.teaId]:'tea-oolong',[S.teaMl]:intake.TILE_SIZES[TEA][1].ml});
  const alerts=all.filter(n=>n.props?.role==='alert');
  assert.deepEqual(alerts.map(text),[m.postMenu.drinkSaveFailed]);
  assert.ok(all.some(n=>n.props?.['aria-pressed']===true&&text(n)===m.postMenu.teaOolong));
  const post=all.find(n=>n.type==='button'&&text(n)===m.postMenu.postDrink);
  assert.ok(post&&!post.props.disabled,'Post drink stays');
 });
}
for(const locale of ['en','ja'])test(locale+': with the tea panel open, an error shows where it came from (reviewer T2, Perplexity be38ec52)',()=>{
 const m=JSON.parse(fs.readFileSync(new URL('../messages/'+locale+'.json',import.meta.url),'utf8'));
 const where=errorFromTea=>{
  const all=panel(locale,{[S.error]:m.postMenu.drinkSaveFailed,[S.errorFromTea]:errorFromTea,[S.teaId]:'tea-black'});
  const teaPanel=all.find(n=>n.props?.id==='drink-tile-sizes');
  const inside=nodes(teaPanel).filter(n=>n.props?.role==='alert');
  return {inside:inside.length,outside:all.filter(n=>n.props?.role==='alert'&&!inside.includes(n)).length};
 };
 assert.deepEqual(where(true),{inside:1,outside:0},'a tea post failure shows in the tea panel only');
 assert.deepEqual(where(false),{inside:0,outside:1},'a caption or undo failure stays outside the tea panel');
});
test('a failed tea post does not close the sheet: postTile closes only after success',()=>{
 const source=fs.readFileSync(new URL('../src/components/IntakeSheet.tsx',import.meta.url),'utf8');
 assert.match(source,/await uploadManager\.postDrink\([\s\S]*?\);\s*close\(\);\s*\} catch/);
});
for(const [stored,expected] of [['tea-green','tea-green'],['tea-oolong','tea-oolong'],['not-a-tea','tea-black'],[null,'tea-black']])test('reopening opens on the last tea posted on this device ('+stored+' -> '+expected+'), at the usual size (PM 23:00Z, review T1)',()=>{
 store.clear();account=accountA;if(stored)store.set(lastTea.lastTeaKey(accountA),stored);
 const listeners={};const sets={};let cursor=0;
 const messages=JSON.parse(fs.readFileSync(new URL('../messages/en.json',import.meta.url),'utf8'));
 const modules={
  react:{useEffect(fn){fn();},useRef:value=>({current:value}),useSyncExternalStore:()=>390,useState:value=>{const index=cursor++;const initial=typeof value==='function'?value():value;return[initial,next=>{(sets[index]??=[]).push(next);}]}},
  'react/jsx-runtime':{jsx,jsxs:jsx,Fragment:'fragment'},
  'next-intl':{useLocale:()=>'en',useTranslations:namespace=>createTranslator({locale:'en',messages,namespace})},
  '@/i18n/format':format,'@/lib/intake/intake':intake,'@/lib/intake/day-summary':daySummary,'@/lib/intake/drink-references':drinkReferences,'@/components/ui/Icon':{Icon:'icon'},...dependencies,
 };
 const exports={};
 const window={addEventListener:(name,fn)=>{listeners[name]=fn;},removeEventListener(){},dispatchEvent(){}};
 vm.runInNewContext(ts.transpileModule(fs.readFileSync(new URL('../src/components/IntakeSheet.tsx',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText,{exports,window,fetch:async()=>({ok:false,json:async()=>({})}),require:name=>{if(name==='@/lib/cancellation')return cancellationModule;assert.ok(name in modules,name);return modules[name]}});
 exports.default({});
 for(const k of Object.keys(sets))delete sets[k];
 const open=Object.entries(listeners).find(([name])=>/open|entry/i.test(name));
 assert.ok(open,'open-entry listener: '+Object.keys(listeners).join(','));
 open[1](new CustomEvent(open[0],{detail:{entry:'drink'}}));open[1]({detail:'drink'});
 // Match the setters by what they hold, not by position: the tea id setter is the
 // only one that receives a TeaId, and the tea size setter is the one the panel's
 // size buttons call with a millilitre value.
 const teaSetter=Object.values(sets).filter(v=>v.some(x=>typeof x==='string'&&x in tea.TEA_REFERENCES));
 assert.equal(teaSetter.length,1,'one setter sets the tea');assert.deepEqual(teaSetter[0],[expected]);
 const source=fs.readFileSync(new URL('../src/components/IntakeSheet.tsx',import.meta.url),'utf8');
 const order=[...source.matchAll(/const \[(\w+),\s*(set\w+)\]\s*=\s*useState/g)].map(m=>m[2]);
 const sizeIndex=order.indexOf('setTeaMl');assert.ok(sizeIndex>=0,'setTeaMl exists');
 assert.deepEqual(sets[sizeIndex],[null],'the tea size goes back to the usual size');
});

for(const [outcome,postDrink,remembered] of [['posted',async()=>{},'tea-green'],['failed',async()=>{throw new Error('offline');},'tea-oolong']])
test('only a posted tea is remembered: '+outcome+' Green after Oolong leaves '+remembered+'; tapping a chip changes nothing (PM 23:00Z)',async()=>{
 store.clear();account=accountA;store.set(lastTea.lastTeaKey(accountA),'tea-oolong');
 const m=JSON.parse(fs.readFileSync(new URL('../messages/en.json',import.meta.url),'utf8'));
 const render=component('src/components/IntakeSheet.tsx','en',{...dependencies,'@/lib/posts/upload-manager':{uploadManager:{postDrink}}},{[S.sizeTile]:TEA,[S.teaId]:'tea-green'},[]);
 const all=nodes(render({embedded:true}));
 all.find(n=>n.type==='button'&&text(n)===m.postMenu.teaGreen).props.onClick();
 assert.equal(store.get(lastTea.lastTeaKey(accountA)),'tea-oolong','a chip tap is not a post');
 all.find(n=>n.type==='button'&&text(n)===m.postMenu.postDrink).props.onClick();
 await new Promise(resolve=>setTimeout(resolve,20)); // onClick is void postTea()
 assert.equal(store.get(lastTea.lastTeaKey(accountA)),remembered);
});
test('the remembered tea: a missing, garbage or unreadable value reads as Black tea; no account remembers nothing',()=>{
 store.clear();assert.equal(lastTea.readLastTea(accountA),'tea-black');
 store.set(lastTea.lastTeaKey(accountA),'__proto__');assert.equal(lastTea.readLastTea(accountA),'tea-black');
 lastTea.rememberTea(accountA,'tea-green');assert.equal(lastTea.readLastTea(accountA),'tea-green');
 lastTea.rememberTea(null,'tea-oolong');assert.equal(lastTea.readLastTea(null),'tea-black');assert.equal(store.size,1,'nothing stored without an account');
 const real=globalThis.localStorage;Object.defineProperty(globalThis,'localStorage',{configurable:true,get(){throw new Error('denied');}});
 try{assert.equal(lastTea.readLastTea(accountA),'tea-black');lastTea.rememberTea(accountA,'tea-oolong');}finally{Object.defineProperty(globalThis,'localStorage',{configurable:true,value:real});}
});
test('per account on one device: A posts Green, then B opens on Black and A still opens on Green (planner 01:00Z)',async()=>{
 store.clear();account=accountA;
 const m=JSON.parse(fs.readFileSync(new URL('../messages/en.json',import.meta.url),'utf8'));
 const render=component('src/components/IntakeSheet.tsx','en',{...dependencies,'@/lib/posts/upload-manager':{uploadManager:{postDrink:async()=>{}}}},{[S.sizeTile]:TEA,[S.teaId]:'tea-green'},[]);
 nodes(render({embedded:true})).find(n=>n.type==='button'&&text(n)===m.postMenu.postDrink).props.onClick();
 await new Promise(resolve=>setTimeout(resolve,20));
 assert.equal(lastTea.readLastTea(accountA),'tea-green');
 account=accountB;assert.equal(lastTea.readLastTea(accountB),'tea-black','B starts on Black');
 assert.equal(lastTea.readLastTea(accountA),'tea-green','A keeps their own');
 account=accountA;
});
test('two taps on Post drink in one frame post once (Perplexity 7a62a4c8)',async()=>{
 store.clear();account=accountA;let posts=0,release;
 const m=JSON.parse(fs.readFileSync(new URL('../messages/en.json',import.meta.url),'utf8'));
 const render=component('src/components/IntakeSheet.tsx','en',{...dependencies,'@/lib/posts/upload-manager':{uploadManager:{postDrink:()=>{posts++;return new Promise(resolve=>{release=resolve;});}}}},{[S.sizeTile]:TEA,[S.teaId]:'tea-green'},[]);
 const post=nodes(render({embedded:true})).find(n=>n.type==='button'&&text(n)===m.postMenu.postDrink);
 post.props.onClick();post.props.onClick();
 await new Promise(resolve=>setTimeout(resolve,20));
 assert.equal(posts,1,'the second tap, before any re-render, is refused');
 release();await new Promise(resolve=>setTimeout(resolve,20));
 post.props.onClick();await new Promise(resolve=>setTimeout(resolve,20));
 assert.equal(posts,2,'after the first post settles, a new tap posts again');release();
});
test('the tea tile and the panel preview round mg the same way (Perplexity 261822bf)',()=>{
 // Today's tea sizes give whole mg; a fractional value is faked to pin the rule.
 const fake={...tea,teaCaffeine:()=>28.8};
 const render=component('src/components/IntakeSheet.tsx','en',{...dependencies,'@/lib/intake/tea-references':fake},{[S.sizeTile]:TEA,[S.teaId]:'tea-green'},[]);
 const all=nodes(render({embedded:true}));
 assert.ok(all.some(n=>n.type==='span'&&text(n)==='29 mg'),'tile shows 29 mg');
 assert.ok(!all.some(n=>/28[.,]8/.test(text(n))),'no unrounded value anywhere');
});
