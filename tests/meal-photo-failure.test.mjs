import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import vm from 'node:vm';import ts from 'typescript';import {createTranslator} from 'next-intl';import {imageIdentity,retainedImageUrl} from '../src/lib/media/retained-image.ts';import {loadPhotoRetry} from './fixtures/photo-retry.mjs';
const source=fs.readFileSync('src/components/Carousel.tsx','utf8'),ast=ts.createSourceFile('Carousel.tsx',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX),fn=ast.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text==='MealPhoto');
const code=ts.transpileModule(fn.getText(ast)+'\nexports.view=MealPhoto;',{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText;
// #1848: a failed photo retries the same address at 1 s, 3 s and 8 s; the error
// line shows only after the fourth failure, on its own card, and a later load clears it.
for(const locale of ['en','ja'])for(const priority of [false,true])test(locale+': '+(priority?'first':'lower')+' photo error is visible on its own card after the last retry fails',()=>{
 const messages=JSON.parse(fs.readFileSync('messages/'+locale+'.json')),t=createTranslator({locale,messages,namespace:'post'}),states=[],effects=[],timers=new Map();let index=0,timerId=0;const exports={};
 const hooks={useState:initial=>{const i=index++;if(!(i in states))states[i]=initial;return[states[i],value=>{states[i]=typeof value==='function'?value(states[i]):value;}];},useRef:()=>({current:null}),useEffect:(run,deps)=>{const i=index++,old=states[i];if(!old||!deps||deps.some((value,k)=>!Object.is(value,old.deps[k]))){old?.cleanup?.();states[i]={deps,cleanup:undefined};effects.push(()=>{states[i].cleanup=run();});}},useCallback:f=>f};
 vm.runInNewContext(code,{exports,AbortController,setTimeout:(run,ms)=>{const id=++timerId;timers.set(id,{run,ms});return id;},clearTimeout:id=>timers.delete(id),require:()=>({jsx:(type,props)=>({type,props}),jsxs:(type,props)=>({type,props}),Fragment:'fragment'}),useTranslations:()=>t,...hooks,usePhotoRetry:loadPhotoRetry(hooks,{setTimeout:(run,ms)=>{const id=++timerId;timers.set(id,{run,ms});return id;},clearTimeout:id=>timers.delete(id)}),registerFirstPhoto:()=>{},finishFirstPhoto:()=>{},firstPhotoUpgrade:()=>new Promise(()=>{}),imageIdentity,retainedImageUrl,feedPhotoSrcSet:()=>'/copy2.webp 2x, /copy3.webp 3x',FEED_PHOTO_SIZES:'100vw',firstPhotoSources:url=>({src:url,sizes:'100vw'}),observeNearViewport:()=>()=>{}});
 const render=()=>{index=0;const tree=exports.view({url:'/copy.webp',priority,alt:'meal'});while(effects.length)effects.shift()();return tree;};
 const parts=tree=>{const children=tree.props.children.flat(Infinity).filter(Boolean);return{img:children.find(child=>child?.type==='img'),box:children.find(child=>child?.type==='div'&&child.props?.['aria-hidden']==='true'),status:children.find(child=>child?.props?.role==='status')};};
 const fire=ms=>{const entries=[...timers.entries()];assert.equal(entries.length,1,'one pending retry');assert.equal(entries[0][1].ms,ms);timers.delete(entries[0][0]);entries[0][1].run();};
 let tree=render();assert.ok(parts(tree).img);
 parts(tree).img.props.onError();tree=render();
 assert.equal(parts(tree).img,undefined,'no broken image while retrying');assert.ok(parts(tree).box,'empty box while retrying');assert.equal(parts(tree).status,undefined);
 fire(1000);tree=render();assert.ok(parts(tree).img);
 parts(tree).img.props.onError();tree=render();fire(3000);tree=render();assert.ok(parts(tree).img);
 parts(tree).img.props.onError();tree=render();fire(8000);tree=render();assert.ok(parts(tree).img);
 parts(tree).img.props.onError();tree=render();
 const status=parts(tree).status;assert.equal(status.props.role,'status');assert.equal(status.props.children,messages.post.mealPhotoFailed);
 // Another photo on the same card starts clean: the line is gone and it retries on its own.
 index=0;const other=exports.view({url:'/other.webp',priority,alt:'meal'});while(effects.length)effects.shift()();tree=other;
 assert.equal(parts(tree).status,undefined,'an old error does not label another photo');assert.ok(parts(tree).img,'the new photo renders');
});
