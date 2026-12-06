import test from'node:test';import assert from'node:assert/strict';import fs from'node:fs';import vm from'node:vm';import ts from'typescript';
function fixture(slides,status){
 const exports={},effects=[],widths=[],observers=[];let reads=0,width=390;
 const element={getBoundingClientRect(){reads++;return{width}}};
 const jsx=(type,props)=>{if(props?.ref)props.ref.current=element;return{type,props}};
 const code=ts.transpileModule(fs.readFileSync(process.env.POST_ACTIONS_SOURCE??new URL('../src/components/PostActions.tsx',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;
 vm.runInNewContext(code,{exports,window:{addEventListener(){},removeEventListener(){},dispatchEvent(){}},ResizeObserver:class{constructor(fn){this.fn=fn;observers.push(this)}observe(target){assert.equal(target,element)}disconnect(){this.disconnected=true}},require:name=>{
  if(name==='@/components/DetailSecondary')return{useDetailSecondary:()=>null};
  if(name==='react')return{useRef:value=>({current:value}),useState:value=>[value,next=>widths.push(next)],useEffect:fn=>effects.push(fn)};
  if(name==='react/jsx-runtime')return{jsx,jsxs:jsx,Fragment:'fragment'};
  if(name==='next-intl')return{useTranslations:()=>key=>key};
  if(name==='@/components/DeferredPrefetchLink')return{default:'a'};
  if(name==='next/link')return{default:'link'};
  if(name==='@/lib/theme/tokens')return{tokens:{spacing:{phone:390}}};
  if(name==='@/components/MealShare')return{default:'meal-share'};
  if(name==='@/components/ThumbsFeedback')return{default:'thumbs'};
  if(name==='@/components/ui/Icon')return{Icon:'icon'};
  if(name==='@/lib/posts/save-optimistic')return{beginBookmark:x=>x,finishBookmark:x=>x};throw Error(name);
 }});
 const tree=exports.default({status,postId:'11111111-1111-4111-8111-111111111111',modelCommentId:null,fingerprint:null,slides});const cleanups=effects.map(fn=>fn());
 return{tree,reads:()=>reads,observers,widths,resize:value=>{width=value;for(const o of observers)o.fn()},cleanup:()=>cleanups.forEach(fn=>fn?.())};
}
test('one-slide post controls do not force layout or subscribe to width changes',()=>{const f=fixture(1);assert.equal(f.reads(),0);assert.equal(f.observers.length,0);f.cleanup()});
test('multi-slide indicators measure initially, track resizes and disconnect',()=>{const f=fixture(3);assert.equal(f.reads(),1);assert.deepEqual(f.widths,[390]);f.resize(280);assert.equal(f.reads(),2);assert.deepEqual(f.widths,[390,280]);f.cleanup();assert.equal(f.observers[0].disconnected,true)});

function nodes(node){if(!node||typeof node!=='object')return[];if(Array.isArray(node))return node.flatMap(nodes);return[node,...nodes(node.props?.children)];}
for(const status of ['queued','processing','needs_input','failed','ready',undefined])test(`feedback appears only after ready: ${status}`,()=>{
 const f=fixture(1,status);assert.equal(nodes(f.tree).some(n=>n.type==='thumbs'),status==='ready');const shares=nodes(f.tree).filter(n=>n.type==='meal-share');assert.equal(shares.length,status==='ready'?1:0,'Share is available only after ready');if(status==='ready'){const parent=nodes(f.tree).find(n=>Array.isArray(n.props?.children)&&n.props.children.includes(shares[0]));const children=parent.props.children;const reply=children.findIndex(n=>n?.props?.href?.endsWith('?reply=1'));assert.ok(reply>=0);assert.equal(children.indexOf(shares[0]),reply+1,'Share follows the reply link');}const slot=nodes(f.tree).find(n=>'data-feedback-slot' in (n.props??{}));assert.ok(slot);assert.equal(slot.props.className,'w-[66px] shrink-0');f.cleanup();
});
