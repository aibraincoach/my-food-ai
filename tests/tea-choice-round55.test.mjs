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


// Round 55 (#1342): useState order in IntakeSheet: 4 error, 11 teaId, 12 sizeTile, 13 teaMl, 14 teaPosting.
const dependencies={
 '@/i18n/display-error':{DisplayError:Error},
 '@/i18n/failure-messages':{useFailureMessages:()=>key=>key},
 '@/lib/posts/capture-failure':{CaptureFailureError:Error,captureFailureText:()=>''},
 '@/components/ui/Sheet':{Sheet:'sheet'},'@/components/ui/Field':{Field:'field'},'@/components/ui/Button':{Button:'button'},
 '@/lib/posts/upload-manager':{uploadManager:{}},'@/lib/intake/tea-references':tea,
 '@/components/VoiceButton':{default:'voice',useVoiceActivity:()=>({active:false,activeRef:{current:false},onActiveChange(){}})},
};
const TEA=intake.DRINK_TILES.findIndex(tile=>tile.id==='tea-black');
test('the drink tiles include black tea, the tile the tea panel opens from',()=>{assert.ok(TEA>=0);});
function nodes(node,out=[]){if(!node||typeof node!=='object')return out;if(Array.isArray(node)){node.forEach(n=>nodes(n,out));return out;}out.push(node);nodes(node.props?.children,out);return out;}
const text=node=>textLeaves(node).join('');
function panel(locale,states,sets){
 const render=component('src/components/IntakeSheet.tsx',locale,dependencies,{12:TEA,...states},sets);
 return nodes(render({embedded:true}));
}
for(const locale of ['en','ja']){
 const m=JSON.parse(fs.readFileSync(new URL('../messages/'+locale+'.json',import.meta.url),'utf8'));
 const caffeine=amount=>m.card.caffeineDetail.replace('{amount}',String(amount));
 test(locale+': three tea chips, one pressed, each at least the tap height',()=>{
  for(const id of Object.keys(tea.TEA_REFERENCES)){
   const all=panel(locale,{11:id});
   const group=all.find(n=>n.props?.['aria-label']===m.postMenu.chooseTea);
   const chips=nodes(group).filter(n=>n.type==='button');
   assert.deepEqual(chips.map(text),Object.values(tea.TEA_REFERENCES).map(r=>m.postMenu[r.messageKey]));
   assert.deepEqual(chips.filter(c=>c.props['aria-pressed']).map(text),[m.postMenu[tea.TEA_REFERENCES[id].messageKey]]);
   for(const chip of chips){assert.match(chip.props.className,/min-h-tap/);assert.match(chip.props.className,/aria-pressed:bg-field/);assert.match(chip.props.className,/aria-pressed:font-semibold/);}
  }
 });
 for(const id of Object.keys(tea.TEA_REFERENCES))for(const size of intake.TILE_SIZES[TEA])test(`${locale}: ${id} at ${size.ml} ml previews round(teaCaffeine) and the USDA source`,()=>{
  const all=panel(locale,{11:id,13:size.ml});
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
  const all=panel(locale,{11:'tea-green',14:true});
  const post=all.find(n=>n.type==='button'&&n.props['aria-busy']);
  assert.equal(text(post),'…');assert.equal(post.props.disabled,true);
  assert.equal(post.props['aria-label'],m.postMenu.posting,'the drawn mark has a spoken name');
  for(const chip of all.filter(n=>n.type==='button'&&'aria-pressed' in n.props))assert.equal(chip.props.disabled,true);
 });
 test(locale+': choosing another tea or size clears a stale drink error',()=>{
  const sets=[];
  const all=panel(locale,{4:m.postMenu.drinkSaveFailed,11:'tea-black'},sets);
  const chip=all.find(n=>n.type==='button'&&'aria-pressed' in n.props&&text(n)===m.postMenu.teaGreen);
  chip.props.onClick();
  assert.deepEqual(sets.filter(([index])=>index===4),[[4,'']],'tea chip clears the error');
  sets.length=0;
  const sizes=nodes(all.find(n=>n.props?.['aria-label']===m.postMenu.drinkSizes.replace('{name}',m.postMenu.drinkTea))).filter(n=>n.type==='button');
  sizes[0].props.onClick();
  assert.deepEqual(sets.filter(([index])=>index===4),[[4,'']],'size clears the error');
 });
 test(locale+': a failed post keeps the chosen tea and size and shows the drink error in the panel',()=>{
  const all=panel(locale,{4:m.postMenu.drinkSaveFailed,11:'tea-oolong',13:intake.TILE_SIZES[TEA][1].ml});
  const alerts=all.filter(n=>n.props?.role==='alert');
  assert.deepEqual(alerts.map(text),[m.postMenu.drinkSaveFailed]);
  assert.ok(all.some(n=>n.props?.['aria-pressed']===true&&text(n)===m.postMenu.teaOolong));
  const post=all.find(n=>n.type==='button'&&text(n)===m.postMenu.postDrink);
  assert.ok(post&&!post.props.disabled,'Post drink stays');
 });
}
test('a failed tea post does not close the sheet: postTile closes only after success',()=>{
 const source=fs.readFileSync(new URL('../src/components/IntakeSheet.tsx',import.meta.url),'utf8');
 assert.match(source,/await uploadManager\.postDrink\([\s\S]*?\);\s*close\(\);\s*\} catch/);
 assert.match(source,/const postTea=async\(\)=>\{[\s\S]*?try\{await postTile\(TEA_TILE,chosenTeaMl\);\}finally\{setTeaPosting\(false\);\}/);
});
test('reopening the sheet resets to Black tea at the usual size until the PM rules on remembering (review T1)',()=>{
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
 assert.equal(teaSetter.length,1,'one setter resets the tea');assert.deepEqual(teaSetter[0],['tea-black']);
 const source=fs.readFileSync(new URL('../src/components/IntakeSheet.tsx',import.meta.url),'utf8');
 const order=[...source.matchAll(/const \[(\w+),\s*(set\w+)\]\s*=\s*useState/g)].map(m=>m[2]);
 const sizeIndex=order.indexOf('setTeaMl');assert.ok(sizeIndex>=0,'setTeaMl exists');
 assert.deepEqual(sets[sizeIndex],[null],'the tea size goes back to the usual size');
});
