import test from'node:test';import assert from'node:assert/strict';import fs from'node:fs';import vm from'node:vm';import ts from'typescript';
import {actionRowDots} from '../src/lib/ui/post-action-dots.ts';
function fixture(slides,status,visibility='everyone'){
 const exports={},effects=[],bounds=[],observers=[];let reads=0,width=390;
 const left={getBoundingClientRect:()=>({right:224})},right={getBoundingClientRect:()=>({left:width-122})};
 const element={getBoundingClientRect(){reads++;return{left:0,width}},querySelectorAll:selector=>selector.includes('-left')?[left]:[right]};
 const jsx=(type,props)=>{if(props?.ref)props.ref.current=element;return{type,props}};
 const raw=fs.readFileSync(process.env.POST_ACTIONS_SOURCE??new URL('../src/components/PostActions.tsx',import.meta.url),'utf8'),parsed=ts.createSourceFile('PostActions.tsx',raw,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);assert.equal(parsed.parseDiagnostics.length,0);
 const code=ts.transpileModule(raw,{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;
 vm.runInNewContext(code,{exports,window:{addEventListener(){},removeEventListener(){},dispatchEvent(){}},ResizeObserver:class{constructor(fn){this.fn=fn;this.targets=[];observers.push(this)}observe(target){this.targets.push(target)}disconnect(){this.disconnected=true}},require:name=>{
  if(name==='@/lib/ui/post-action-dots')return{actionRowDots};
  if(name==='@/components/DetailSecondary')return{useDetailSecondary:()=>null};
  if(name==='react')return{useRef:value=>({current:value}),useState:value=>[value,next=>bounds.push(typeof next==='function'?next(bounds.at(-1)??null):next)],useEffect:fn=>effects.push(fn)};
  if(name==='react/jsx-runtime')return{jsx,jsxs:jsx,Fragment:'fragment'};
  if(name==='next-intl')return{useTranslations:()=>key=>key};
  if(name==='@/components/DeferredPrefetchLink')return{default:'a'};
  if(name==='@/lib/ui/focus-comment')return{focusCommentField(){}};
  if(name==='@/components/MealShare')return{default:'meal-share'};
  if(name==='@/components/ThumbsFeedback')return{default:'thumbs'};
  if(name==='@/components/ui/Icon')return{Icon:'icon'};
  if(name==='@/lib/posts/save-optimistic')return{beginBookmark:x=>x,finishBookmark:x=>x};throw Error(name);
 }});
 const tree=exports.default({status,post:status?{status,visibility,share_code:'AbCd2345',caption:'Rice'}:undefined,postId:'11111111-1111-4111-8111-111111111111',modelCommentId:null,fingerprint:null,slides});const cleanups=effects.map(fn=>fn());
 return{tree,reads:()=>reads,observers,bounds,resize:value=>{width=value;for(const o of observers)o.fn()},cleanup:()=>cleanups.forEach(fn=>fn?.())};
}
test('one-slide post controls do not measure layout or subscribe',()=>{const f=fixture(1);assert.equal(f.reads(),0);assert.equal(f.observers.length,0);f.cleanup()});
test('multi-slide indicators reserve measured left/right hit rectangles and observe control resizes',()=>{const f=fixture(3);assert.equal(f.reads(),1);assert.deepEqual(JSON.parse(JSON.stringify(f.bounds)),[{width:390,leftEnd:224,rightStart:268}]);assert.equal(f.observers[0].targets.length,3);f.resize(320);assert.equal(f.reads(),2);assert.equal(f.bounds.at(-1).rightStart,198);assert.equal(actionRowDots(f.bounds.at(-1),3),null);f.cleanup();assert.equal(f.observers[0].disconnected,true)});
function nodes(node){if(!node||typeof node!=='object')return[];if(Array.isArray(node))return node.flatMap(nodes);return[node,...nodes(node.props?.children)];}
for(const status of ['queued','processing','needs_input','failed','ready',undefined])test(`share status and right-end owner placement: ${status}`,()=>{
 const f=fixture(1,status),all=nodes(f.tree);// #1597: the question and its thumbs have their own row above this one.
 assert.equal(all.some(n=>n.type==='thumbs'||'data-feedback-slot'in(n.props??{})),false);const shares=all.filter(n=>n.type==='meal-share');assert.equal(shares.length,status?1:0,'a public meal can be shared before its numbers');assert.ok(shares.every(share=>share.props.icon));
 if(status){const row=all.find(n=>n.props.ref),last=row.props.children.filter(Boolean).at(-1);assert.equal(last.props['data-post-action-right'],true);assert.equal(last.props['aria-label'],'saveMeal','the bookmark ends the row');assert.ok(nodes(row.props.children.filter(Boolean).at(-2)).includes(shares[0]),'the link is right before it');}
 f.cleanup();
});
test('a ready Followers post does not mount a public share action',()=>{
 const f=fixture(1,'ready','followers');assert.ok(!nodes(f.tree).some(n=>n.type==='meal-share'));f.cleanup();
});
for(const width of [320,390,430])for(const detail of [false,true])for(const drink of [false,true])for(const ready of [false,true])test(`dots within actual controls: ${width}px ${detail?'detail':'feed'} ${drink?'drink':'food'} ${ready?'ready':'pending'}`,()=>{
 // Explicit hit bounds include16px inset,44px bookmark/share targets and18px
 // bookmark/share gap. Left group differs by feedback slot/details presence.
 const leftEnd=(detail?166:224)-(drink?84:0),rightStart=width-16-44-(!detail&&ready?44+18:0),bounds={width,leftEnd,rightStart};
 const actual=actionRowDots(bounds,3),available=rightStart-leftEnd-16;
 if(available<28)assert.equal(actual,null);else{assert.ok(actual.center-actual.width/2>=leftEnd+8);assert.ok(actual.center+actual.width/2<=rightStart-8);assert.equal(actual.width,28);}
 assert.equal(actionRowDots(bounds,80),null,'no partial/cropped selected dot when the full sequence cannot fit');
});
test('390px ready-food counterexample formerly overlaps the bookmark; measured gap does not',()=>{const oldCenter=Math.max(16+44+150+78+8+14,Math.min(390/2,390-48-14));assert.ok(oldCenter-14<312&&oldCenter+14>268);const next=actionRowDots({width:390,leftEnd:224,rightStart:268},3);assert.deepEqual(next,{width:28,center:246});assert.ok(next.center+next.width/2<268)});
test('unmeasured/invalid bounds and single slides never render pagination',()=>{assert.equal(actionRowDots(null,3),null);for(const width of [NaN,Infinity,-1])assert.equal(actionRowDots({width,leftEnd:0,rightStart:100},3),null);assert.equal(actionRowDots({width:390,leftEnd:0,rightStart:390},1),null)});
