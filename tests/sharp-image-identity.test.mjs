import {threadVmRequire} from './fixtures/thread-vm-require.mjs';
import * as readingFormat from '../src/i18n/format.ts';
import {servingsMessageValues} from '../src/i18n/servings.ts';
import {englishIntl,englishIntlServer} from './fixtures/english-intl.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {feedPhotoSrcSet,firstPhotoSources,FEED_PHOTO_SIZES} from '../src/lib/posts/feed-photo-url.ts';
import {imageIdentity,retainedImageUrl} from '../src/lib/media/retained-image.ts';
import {photoBoxStyle,desktopPhotoVars} from '../src/lib/media/photo-box.ts';
import {loadPhotoRetry} from './fixtures/photo-retry.mjs';
const first='/api/media/feed/owner/post/first/sharp-v2-1080.webp',second='/api/media/feed/owner/post/second/sharp-v2-1080.webp';
function component(file,name){
 const slots=[],images=[];let cursor=0,effects=[],lastTree;
 const hooks={useState(initial){const i=cursor++;if(!(i in slots))slots[i]=typeof initial==='function'?initial():initial;return[slots[i],value=>{slots[i]=typeof value==='function'?value(slots[i]):value;}];},useRef(initial){const i=cursor++;return slots[i]??=( {current:initial});},useEffect(run,deps){const i=cursor++,old=slots[i];if(!old||deps.some((value,index)=>!Object.is(value,old.deps[index]))){effects.push(()=>{old?.cleanup?.();slots[i]={deps,cleanup:run()};});}},useLayoutEffect(){cursor++;},useCallback(fn){return fn;}};
 const timers=new Map();let timerId=0;const timerImpl={setTimeout(run,ms){const id=++timerId;timers.set(id,{run,ms});return id;},clearTimeout(id){timers.delete(id);}};
 const source=readFileSync(new URL('../src/components/'+file,import.meta.url),'utf8')+`\nexport {${name}};`;
 const compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText,exports={};
 vm.runInNewContext(compiled,{exports,Image:class{constructor(){images.push(this);}},require:threadVmRequire(dependency=>{
 if(dependency==='next-intl')return englishIntl;
 if(dependency==='next-intl/server')return englishIntlServer;
 if(dependency==='@/i18n/format')return readingFormat;
 if(dependency==='@/i18n/servings')return {servingsMessageValues};

  if(dependency==='react')return hooks;
  if(dependency==='@/lib/media/photo-retry')return{usePhotoRetry:loadPhotoRetry(hooks,timerImpl)};
  if(dependency==='react/jsx-runtime')return{jsx:(type,props)=>({type,props}),jsxs:(type,props)=>({type,props})};
  if(dependency==='@/lib/posts/feed-photo-url')return{feedPhotoSrcSet,firstPhotoSources,FEED_PHOTO_SIZES,registerFirstPhoto:()=>{},firstPhotoUpgrade:()=>new Promise(()=>{})};
  if(dependency==='@/lib/media/retained-image')return{imageIdentity,retainedImageUrl};
  if(dependency==='@/lib/media/photo-box')return{photoBoxStyle,desktopPhotoVars};
  return{};
 })});
 return{images,get tree(){return lastTree;},fire(ms){const entries=[...timers.entries()];assert.equal(entries.length,1,'one pending retry');assert.equal(entries[0][1].ms,ms,'retry delay');timers.delete(entries[0][0]);entries[0][1].run();},render(props){cursor=0;effects=[];const tree=exports[name](props);lastTree=tree;for(const effect of effects)effect();const find=node=>!node?undefined:node.type==='img'?node.props:Array.isArray(node)?node.map(find).find(Boolean):find(node.props?.children);return find(tree);}};
}
// #1848: a failed meal photo retries the same address at 1 s, 3 s and 8 s; the
// line shows only after the last try fails, and a different address starts clean.
const fail=(view,url,props)=>{let image=view.render(props(url));assert.ok(image,'photo renders');image.onError();view.render(props(url));assert.equal(view.render(props(url)),undefined,'no broken image while retrying');assert.match(JSON.stringify(view.tree),/bg-card/,'empty photo box while retrying');assert.doesNotMatch(JSON.stringify(view.tree),/Meal photo could not be loaded/);view.fire(1000);image=view.render(props(url));assert.ok(image);image.onError();view.render(props(url));view.fire(3000);image=view.render(props(url));assert.ok(image);image.onError();view.render(props(url));view.fire(8000);image=view.render(props(url));assert.ok(image);image.onError();view.render(props(url));assert.match(JSON.stringify(view.tree),/Meal photo could not be loaded/);};
test('Photo: a failed photo retries the same address, the line shows after the last try, and a failed identity stays on its fallback',()=>{
 const view=component('PostOpenFrame.tsx','Photo');
 let image=view.render({post:{photoUrl:first,slides:[],caption:'Meal'},square:true});assert.equal(image.srcSet,feedPhotoSrcSet(first));
 image.onError();assert.equal(view.render({post:{photoUrl:first,slides:[],caption:'Meal'},square:true}),undefined,'empty box while retrying');
 view.fire(1000);image=view.render({post:{photoUrl:first,slides:[],caption:'Meal'},square:true});
 assert.equal(image.src,first,'same address retried');assert.equal(image.srcSet,undefined,'the failed sharp candidate is not requested again');
 image.onError();view.render({post:{photoUrl:first,slides:[],caption:'Meal'},square:true});view.fire(3000);image=view.render({post:{photoUrl:first,slides:[],caption:'Meal'},square:true});image.onError();view.render({post:{photoUrl:first,slides:[],caption:'Meal'},square:true});view.fire(8000);image=view.render({post:{photoUrl:first,slides:[],caption:'Meal'},square:true});image.onError();view.render({post:{photoUrl:first,slides:[],caption:'Meal'},square:true});
 assert.match(JSON.stringify(view.tree),/Meal photo could not be loaded/);
 image=view.render({post:{photoUrl:second,slides:[],caption:'Meal'},square:true});assert.equal(image.src,second);assert.equal(image.srcSet,feedPhotoSrcSet(second));assert.doesNotMatch(JSON.stringify(view.tree),/Meal photo could not be loaded/,'a new address starts clean');
 assert.equal(view.render({post:{photoUrl:first,slides:[],caption:'Meal'},square:true}),undefined,'the failed identity stays failed: empty box, no broken mark');
 assert.match(JSON.stringify(view.tree),/Meal photo could not be loaded/);
});
test('DetailImage uses the cacheable copy even with outlines, and never preloads a signed original',()=>{
 const view=component('OutlineOverlay.tsx','DetailImage');
 const props=url=>({photo:{id:'photo',url:url.replace('/sharp-v2-1080.webp','/original.jpg'),previewUrl:url},alt:'Meal',sizes:'390px',sharp:true});
 let image=view.render(props(first));
 assert.equal(view.images.length,0,'outlines must not create an original-image request');
 assert.equal(image.src,first);assert.equal(image.srcSet,feedPhotoSrcSet(first));assert.equal(image.sizes,'390px');
 image=view.render(props(second));assert.equal(image.src,second);assert.equal(image.srcSet,feedPhotoSrcSet(second));
 assert.equal(view.images.length,0);
});
test('DetailImage failure is visible after the last retry and never retries another density or signed route',()=>{
 const view=component('OutlineOverlay.tsx','DetailImage');
 const props=url=>({photo:{url:url.replace('/sharp-v2-1080.webp','/original.jpg'),previewUrl:url},alt:'Meal',sizes:'390px'});
 fail(view,first,props);
 let image=view.render(props(second));assert.equal(image.src,second);assert.equal(image.srcSet,feedPhotoSrcSet(second),'a new address starts clean');
 assert.doesNotMatch(JSON.stringify(view.tree),/Meal photo could not be loaded/);
 assert.equal(view.images.length,0);
});
test('the first card retries the same address and only the last failure shows the line',()=>{
 const view=component('Carousel.tsx','MealPhoto'),props=url=>({url,priority:true,alt:'Meal'});
 fail(view,first,props);
 const image=view.render(props(second));assert.equal(image.src,firstPhotoSources(second).src);assert.equal(image.srcSet,firstPhotoSources(second).srcSet);
 assert.doesNotMatch(JSON.stringify(view.tree),/Meal photo could not be loaded/,'an old error does not label another photo');
});
