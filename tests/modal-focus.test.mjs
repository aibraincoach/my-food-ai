import {spoken} from '../src/i18n/phrases.ts';
import ts from 'typescript';import {readFileSync} from 'node:fs';
import test from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';
import {modalDOM,compile} from './fixtures/modal-dom.mjs';
function page(){const h=modalDOM(),{Element:E,document:d}=h,main=new E('main',d.body),heading=new E('h1',main),card=new E('article',main,{'data-post-id':'meal'}),trigger=new E('button',card),portal=new E('div',d.body),panel=new E('div',portal,{tabindex:-1}),first=new E('button',panel),last=new E('button',panel);trigger.focus();return{...h,main,heading,card,trigger,portal,panel,first,last};}
test('capture and modal focus cycle in both directions, inert background and contain programmatic focus',()=>{const h=page(),session=h.lib.openModalFocus(h.panel,{trigger:h.trigger,boundary:h.portal,onDismiss(){}});assert.equal(h.main.inert,true);h.frame();assert.equal(h.document.activeElement,h.first);h.emit('keydown',{key:'Tab',shiftKey:true});assert.equal(h.document.activeElement,h.last);h.emit('keydown',{key:'Tab'});assert.equal(h.document.activeElement,h.first);h.document.activeElement=h.trigger;h.emitFocus(h.trigger);assert.equal(h.document.activeElement,h.first);session.release();assert.equal(h.main.inert,false);assert.equal(h.document.activeElement,h.trigger);assert.equal(h.trigger.focusCalls.at(-1).preventScroll,true);});
test('deleted, disabled, hidden and nonfocusable triggers fall back to card then heading',()=>{for(const invalid of ['deleted','disabled','hidden','nonfocusable']){const h=page();const target=h.lib.modalReturnTarget(h.trigger),session=h.lib.openModalFocus(h.panel,{...target,boundary:h.portal,onDismiss(){}});if(invalid==='deleted')h.trigger.connected=false;if(invalid==='disabled')h.trigger.disabled=true;if(invalid==='hidden')h.trigger.visible=false;if(invalid==='nonfocusable')h.trigger.tag='div';session.release();assert.equal(h.document.activeElement,h.card,invalid);assert.equal(h.card.focusCalls.at(-1).preventScroll,true);h.card.connected=false;const next=h.lib.openModalFocus(h.panel,{...target,boundary:h.portal,onDismiss(){}});next.release();assert.equal(h.document.activeElement,h.heading,invalid);assert.equal(h.heading.focusCalls.at(-1).preventScroll,true);}});
test('menu return target is its summary, even when the hidden row was active',()=>{const h=page(),details=new h.Element('details',h.card),summary=new h.Element('summary',details),row=new h.Element('button',details);const target=h.lib.modalReturnTarget(row);assert.equal(target.trigger,summary);const session=h.lib.openModalFocus(h.panel,{...target,boundary:h.portal,onDismiss(){}});row.visible=false;session.release();assert.equal(h.document.activeElement,summary);});
test('nested scopes dismiss only the top dialog and retain outer locks and focus',()=>{const h=page();let outerCloses=0,innerCloses=0;const outer=h.lib.openModalFocus(h.panel,{trigger:h.trigger,boundary:h.portal,onDismiss(){outerCloses++;}});h.frame();const innerPortal=new h.Element('div',h.panel),innerPanel=new h.Element('div',innerPortal,{tabindex:-1}),innerButton=new h.Element('button',innerPanel),inner=h.lib.openModalFocus(innerPanel,{trigger:h.first,boundary:innerPortal,onDismiss(){innerCloses++;}});h.frame();assert.equal(h.document.activeElement,innerButton);h.emit('keydown',{key:'Escape'});assert.equal(innerCloses,1);assert.equal(outerCloses,0);inner.release();inner.release();assert.equal(h.main.inert,true);assert.equal(h.document.activeElement,h.first);h.emit('keydown',{key:'Escape'});assert.equal(outerCloses,1);outer.release();assert.equal(h.main.inert,false);assert.equal(h.document.activeElement,h.trigger);});
test('out-of-order release keeps the remaining modal lock and never restores behind it',()=>{const h=page(),outer=h.lib.openModalFocus(h.panel,{trigger:h.trigger,boundary:h.portal,onDismiss(){}}),innerPortal=new h.Element('div',h.panel),innerPanel=new h.Element('div',innerPortal,{tabindex:-1}),innerButton=new h.Element('button',innerPanel),inner=h.lib.openModalFocus(innerPanel,{trigger:h.first,boundary:innerPortal,onDismiss(){}});h.frame();outer.release();assert.equal(h.main.inert,true);assert.equal(h.document.activeElement,innerButton);inner.release();assert.equal(h.main.inert,false);});
test('sheet panel landmark is focused when chosen as initial target, not the first control',()=>{const h=page();new h.Element('button',h.panel);new h.Element('input',h.panel,{type:'text'});const session=h.lib.openModalFocus(h.panel,{boundary:h.portal,modal:true,initialFocus:()=>h.panel,onDismiss(){}});h.frame();assert.equal(h.document.activeElement,h.panel);assert.equal(h.panel.focusCalls.length,1);session.release();});
for(const route of ['close button','Escape','scrim','Cancel'])test(`Sheet ${route} releases inertness, returns to actual trigger without scrolling`,()=>{
 const h=page(),effects=[],cleanups=[];let closes=0,scrollLocks=0;
 const onClose=()=>{closes++;while(cleanups.length)cleanups.pop()();};
 const jsx=(type,props)=>({type,props}),exports={};
 vm.runInNewContext(compile('../../src/components/ui/Sheet.tsx'),{exports,...h.globals,require(name){
  if(name==='react')return{useRef:value=>({current:value}),useState:fn=>[fn()],useSyncExternalStore:()=>true,useEffect:fn=>effects.push(fn)};
  if(name==='react/jsx-runtime')return{jsx,jsxs:jsx};if(name==='react-dom')return{createPortal:n=>n};
  if(name==='next-intl')return{useTranslations:()=>key=>key};if(name==='@/lib/ui/modal')return h.lib;
  if(name==='@/lib/ui/scroll-lock')return{lockBodyScroll:()=>{scrollLocks++;return()=>scrollLocks--;}};
  if(name==='@/i18n/phrases')return{spoken};
  if(name==='@/components/ui/Icon')return{Icon:'icon'};throw Error(name);
 }});
 const nodes=[],tree=exports.Sheet({open:true,modal:true,confirmation:route==='Cancel',label:'Me\u200bal',onClose,returnFocus:{trigger:h.trigger},children:jsx('button',{onClick:onClose,children:'Cancel'})});
 function mount(n,parent){if(!n||typeof n!=='object')return;if(Array.isArray(n)){n.forEach(v=>mount(v,parent));return;}nodes.push(n);const el=new h.Element(n.type,parent,{'tabindex':n.props.tabIndex??(n.type==='button'?0:-1)});if(n.props.ref)n.props.ref.current=el;mount(n.props.children,el);}
 mount(tree,h.document.body);effects.forEach(fn=>{const cleanup=fn();if(cleanup)cleanups.push(cleanup);});h.frame();assert.equal(h.main.inert,true);
 assert.equal(nodes.find(n=>n.props.role==='dialog').props['aria-label'],'Meal','a name read aloud carries no line-break marks');
 if(route==='Escape')h.emit('keydown',{key:'Escape'});
 else if(route==='scrim')nodes.find(n=>n.type==='button'&&n.props.tabIndex===-1).props.onClick();
 else if(route==='Cancel')nodes.find(n=>n.props.children==='Cancel').props.onClick();
 else nodes.find(n=>n.type==='button'&&n.props.className?.includes('absolute right-4')).props.onClick();
 assert.equal(closes,1);assert.equal(scrollLocks,0);assert.equal(h.main.inert,false);assert.equal(h.document.activeElement,h.trigger);assert.equal(h.trigger.focusCalls.at(-1).preventScroll,true);
});

// Exercise the camera's actual lifecycle effect and its authored click handlers,
// without starting camera, storage, network or the unrelated upload effects.
const captureSource=readFileSync(new URL('../src/components/CaptureSheet.tsx',import.meta.url),'utf8');
const captureAST=ts.createSourceFile('CaptureSheet.tsx',captureSource,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
let cameraEffect;const cameraScrims=[];let cameraClose,composerClose,cameraRefCallback,cameraBackdropInitializer;
function walk(node){
 if(ts.isVariableDeclaration(node)&&node.name.getText(captureAST)==='captureBackdrop')cameraBackdropInitializer=node.initializer.getText(captureAST);
 if(ts.isVariableDeclaration(node)&&node.name.getText(captureAST)==='captureDialogRef')cameraRefCallback=node.initializer.arguments[0].getText(captureAST);
 if(ts.isCallExpression(node)&&node.expression.getText(captureAST)==='useEffect'&&node.arguments[0]?.getText(captureAST).includes("record('sheet','capture-open')"))cameraEffect=node.arguments[0].getText(captureAST);
 if(ts.isJsxOpeningElement(node)){
  const attrs=node.attributes.properties,ref=attrs.find(a=>a.name?.getText(captureAST)==='ref')?.initializer?.expression?.getText(captureAST),click=attrs.find(a=>a.name?.getText(captureAST)==='onClick')?.initializer?.expression?.getText(captureAST);
  if(ref==='captureDialogRef')cameraScrims.push(attrs.find(ts.isJsxSpreadAttribute)?.expression.getText(captureAST));
  if(ref==='closeRef')cameraClose=click;
  if(node.tagName.getText(captureAST)==='LightComposer')composerClose=attrs.find(a=>a.name?.getText(captureAST)==='onBack')?.initializer?.expression?.getText(captureAST);
 }
 ts.forEachChild(node,walk);
}
walk(captureAST);
for(const route of ['close button','composer close button','Escape','scrim'])test(`camera ${route} restores the plus opener and unlocks the background`,()=>{
 const h=page();let released,closed=0,scrollLocks=0;
 const closeDraft=()=>{closed++;released();};
 const context={...h.globals,record(){},focusScopeRef:{current:null},dialogRef:{current:h.panel},closeRef:{current:h.first},initialMode:'photo',returnFocus:{trigger:h.trigger},postingRef:{current:false},takingPhotoRef:{current:false},closeDraftRef:{current:closeDraft},closeDraft,lockBodyScroll:()=>{scrollLocks++;return()=>scrollLocks--;},openModalFocus:h.lib.openModalFocus};
 context.backdropGesture=h.lib.backdropDismiss();
 const expression=text=>vm.runInNewContext(ts.transpileModule(`(${text})`,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText,context);
 assert.ok(cameraBackdropInitializer);context.captureBackdrop=expression(cameraBackdropInitializer);
 assert.ok(cameraEffect);released=expression(cameraEffect)();h.frame();assert.equal(h.main.inert,true);
 if(route==='Escape')h.emit('keydown',{key:'Escape'});
 if(route==='close button'||route==='composer close button'){const handler=route==='close button'?cameraClose:composerClose;assert.equal(handler,'closeDraft');expression(handler)();}
 if(route==='scrim'){
  assert.equal(cameraScrims.length,2,'camera and composer roots both dismiss only on outside taps');
  for(const name of cameraScrims){const handlers=expression(name);handlers.onPointerDown({target:h.first,currentTarget:h.panel,button:0});handlers.onPointerUp({target:h.first,currentTarget:h.panel,button:0});handlers.onClick({target:h.first,currentTarget:h.panel});}
  assert.equal(closed,0,'a content tap must not dismiss');const handlers=expression(cameraScrims[0]);handlers.onPointerDown({target:h.panel,currentTarget:h.panel,button:0});handlers.onPointerUp({target:h.panel,currentTarget:h.panel,button:0});handlers.onClick({target:h.panel,currentTarget:h.panel});
 }
 assert.equal(closed,1);assert.equal(scrollLocks,0);assert.equal(h.main.inert,false);assert.equal(h.document.activeElement,h.trigger);assert.equal(h.trigger.focusCalls.at(-1).preventScroll,true);
});

test('camera Escape and scrim do nothing while a photo is being taken and dismiss once it is not',()=>{
 const h=page();let released,closed=0,scrollLocks=0;
 const closeDraft=()=>{closed++;released();};
 const context={...h.globals,record(){},focusScopeRef:{current:null},dialogRef:{current:h.panel},closeRef:{current:h.first},initialMode:'photo',returnFocus:{trigger:h.trigger},postingRef:{current:false},takingPhotoRef:{current:true},closeDraftRef:{current:closeDraft},closeDraft,lockBodyScroll:()=>{scrollLocks++;return()=>scrollLocks--;},openModalFocus:h.lib.openModalFocus};
 context.backdropGesture=h.lib.backdropDismiss();
 const expression=text=>vm.runInNewContext(ts.transpileModule(`(${text})`,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText,context);
 assert.ok(cameraBackdropInitializer);context.captureBackdrop=expression(cameraBackdropInitializer);
 assert.ok(cameraEffect);released=expression(cameraEffect)();h.frame();
 h.emit('keydown',{key:'Escape'});
 const handlers=expression(cameraScrims[0]);handlers.onPointerDown({target:h.panel,currentTarget:h.panel,button:0});handlers.onPointerUp({target:h.panel,currentTarget:h.panel,button:0});handlers.onClick({target:h.panel,currentTarget:h.panel});
 assert.equal(closed,0,'Escape and an outside tap do nothing while taking the photo');
 assert.equal(h.main.inert,true,'background stays locked while taking the photo');
 context.takingPhotoRef.current=false;
 h.emit('keydown',{key:'Escape'});
 assert.equal(closed,1,'Escape closes normally once the photo is ready or has failed');
 assert.equal(h.main.inert,false);assert.equal(h.document.activeElement,h.trigger);
});

for(const route of ['Cancel','Escape','scrim'])test(`delete ${route} keeps the meal and returns to its menu without a DELETE request`,()=>{
 const h=page(),details=new h.Element('details',h.card),summary=new h.Element('summary',details),row=new h.Element('button',details);
 row.focus();let index=0,mounted=false,requests=0;const slots=[],effects=[],exports={};
 const jsx=(type,props)=>({type,props});
 vm.runInNewContext(compile('../../src/components/DeletePostSheet.tsx'),{exports,...h.globals,fetch(){requests++;throw Error('Dismissal must not fetch');},require(name){
  if(name==='react')return{useState:initial=>{const i=index++;if(!slots[i])slots[i]={value:initial};return[slots[i].value,value=>{slots[i].value=value;}];},useRef:initial=>{const i=index++;return slots[i]??=( {current:initial});},useEffect:fn=>{if(!mounted)effects.push(fn);}};
  if(name==='react/jsx-runtime')return{jsx,jsxs:jsx,Fragment:'fragment'};
  if(name==='next-intl')return{useLocale:()=> 'en',useTranslations:()=>key=>key};
  if(name==='next/navigation')return{useRouter:()=>({refresh(){}}),usePathname:()=> '/'};
  if(name==='@/components/ui/Sheet')return{Sheet:'sheet'};
  if(name==='@/lib/ui/modal')return h.lib;
  if(name==='@/i18n/display-error')return{DisplayError:Error};
  if(name==='@/i18n/format')return{formatDate:()=>'',formatEnergy:()=>''};
  if(name==='@/lib/nutrition/totals')return{sumNutrition:()=>({calories:0})};
  if(name==='@/components/UndoToast')return{default:'toast'};throw Error(name);
 }});
 const render=()=>{index=0;return exports.default();};
 const find=(tree,predicate)=>{if(!tree||typeof tree!=='object')return null;if(Array.isArray(tree))return tree.map(n=>find(n,predicate)).find(Boolean);return predicate(tree)?tree:find(tree.props?.children,predicate);};
 render();mounted=true;effects.forEach(fn=>fn());h.emit('delete-post',{detail:{id:'meal'}});
 const tree=render(),sheet=find(tree,n=>n.type==='sheet');assert.equal(sheet.props.open,true);assert.equal(sheet.props.returnFocus.trigger,summary);
 const session=h.lib.openModalFocus(h.panel,{...sheet.props.returnFocus,boundary:h.portal,onDismiss:sheet.props.onClose});h.frame();
 if(route==='Cancel')find(tree,n=>n.type==='button'&&n.props.children==='cancel').props.onClick();
 else if(route==='Escape')h.emit('keydown',{key:'Escape'});
 else sheet.props.onClose();
 assert.equal(find(render(),n=>n.type==='sheet').props.open,false);session.release();assert.equal(requests,0);assert.equal(h.document.activeElement,summary);assert.equal(summary.focusCalls.at(-1).preventScroll,true);
});

test('a replaced meal card remains the fallback when its original trigger was removed',()=>{
 const h=page(),target=h.lib.modalReturnTarget(h.trigger),session=h.lib.openModalFocus(h.panel,{...target,boundary:h.portal,onDismiss(){}});
 h.card.connected=false;const replacement=new h.Element('article',h.main,{'data-post-id':'meal'});
 session.release();assert.equal(h.document.activeElement,replacement);assert.equal(replacement.focusCalls.at(-1).preventScroll,true);
});

for(const direction of ['textarea-to-backdrop','backdrop-to-textarea'])test(`camera ${direction} drag preserves the draft; a normal outside tap closes and restores focus`,()=>{
 const h=page(),textarea=new h.Element('textarea',h.panel);let closed=0,session;
 const handlers=h.lib.backdropDismiss(()=>{closed++;session.release();});
 session=h.lib.openModalFocus(h.panel,{trigger:h.trigger,boundary:h.portal,onDismiss(){}});h.frame();textarea.focus();
 const down=direction==='textarea-to-backdrop'?textarea:h.panel,up=direction==='textarea-to-backdrop'?h.panel:textarea;
 handlers.onPointerDown({target:down,currentTarget:h.panel,button:0});
 handlers.onPointerUp({target:up,currentTarget:h.panel,button:0});
 // Browser click retargeting to the common ancestor must not convert a drag to a tap.
 handlers.onClick({target:h.panel,currentTarget:h.panel});
 assert.equal(closed,0);assert.equal(h.main.inert,true);assert.equal(h.document.activeElement,textarea);
 handlers.onPointerDown({target:h.panel,currentTarget:h.panel,button:0});
 handlers.onPointerUp({target:h.panel,currentTarget:h.panel,button:0});
 handlers.onClick({target:h.panel,currentTarget:h.panel});
 assert.equal(closed,1);assert.equal(h.main.inert,false);assert.equal(h.document.activeElement,h.trigger);assert.equal(h.trigger.focusCalls.at(-1).preventScroll,true);
});
test('cancelled, incomplete and content-click backdrop gestures never dismiss',()=>{
 const h=page();let closed=0;const handlers=h.lib.backdropDismiss(()=>closed++);
 handlers.onPointerDown({target:h.panel,currentTarget:h.panel,button:0});handlers.onPointerCancel();handlers.onPointerUp({target:h.panel,currentTarget:h.panel,button:0});handlers.onClick({target:h.panel,currentTarget:h.panel});assert.equal(closed,0);
 handlers.onPointerDown({target:h.panel,currentTarget:h.panel,button:0});handlers.onClick({target:h.panel,currentTarget:h.panel});assert.equal(closed,0,'missing pointerup fails closed');
 handlers.onPointerDown({target:h.panel,currentTarget:h.panel,button:0});handlers.onPointerUp({target:h.panel,currentTarget:h.panel,button:0});handlers.onClick({target:h.first,currentTarget:h.panel});assert.equal(closed,0);
 handlers.onClick({target:h.panel,currentTarget:h.panel});assert.equal(closed,0,'the previous click consumed the gesture');
});
test('capture retains its scroll lock when a missing root prevents focus setup',()=>{
 let locks=0;const context={record(){},dialogRef:{current:null},lockBodyScroll:()=>{locks++;return()=>locks--;}};
 const effect=vm.runInNewContext(ts.transpileModule(`(${cameraEffect})`,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText,context);
 const release=effect();assert.equal(locks,1);assert.equal(typeof release,'function');release();assert.equal(locks,0);
});
test('capture camera/composer/text/barcode/label root replacements retain focus containment and the opener',()=>{
 const h=page(),focusScopeRef={current:null};let scrollLocks=0;
 const context={...h.globals,record(){},dialogRef:{current:h.panel},closeRef:{current:h.first},focusScopeRef,initialMode:'photo',returnFocus:{trigger:h.trigger},postingRef:{current:false},takingPhotoRef:{current:false},closeDraftRef:{current(){}},lockBodyScroll:()=>{scrollLocks++;return()=>scrollLocks--;},openModalFocus:h.lib.openModalFocus};
 const expression=text=>vm.runInNewContext(ts.transpileModule(`(${text})`,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText,context);
 const release=expression(cameraEffect)(),setRoot=expression(cameraRefCallback);h.frame();
 let oldRoot=h.panel;
 for(const mode of ['composer','photo','text','barcode','label']){
  oldRoot.connected=false;setRoot(null);
  const root=new h.Element('div',h.portal,{tabindex:-1}),first=new h.Element(mode==='text'?'textarea':'button',root),last=new h.Element('button',root);
  context.closeRef.current=first;setRoot(root);
  assert.equal(h.main.inert,true,mode+' keeps background inert');assert.equal(scrollLocks,1);
  assert.equal(h.document.activeElement,first,mode+' focuses the new root');
  h.emit('keydown',{key:'Tab',shiftKey:true});assert.equal(h.document.activeElement,last,mode);
  h.emit('keydown',{key:'Tab'});assert.equal(h.document.activeElement,first,mode);
  h.document.activeElement=h.trigger;h.emitFocus(h.trigger);assert.equal(root.contains(h.document.activeElement),true,mode);
  oldRoot=root;
 }
 release();assert.equal(h.main.inert,false);assert.equal(scrollLocks,0);assert.equal(h.document.activeElement,h.trigger);
});
test('a nonmodal Sheet keeps its existing navigation-pill focus path and leaves the background active',()=>{
 const h=page(),pill=new h.Element('nav',h.main,{'data-pill':''}),pillButton=new h.Element('button',pill);
 const session=h.lib.openModalFocus(h.panel,{trigger:h.trigger,modal:false,onDismiss(){}});h.frame();assert.equal(h.main.inert,false);
 h.emit('keydown',{key:'Tab'});assert.equal(h.document.activeElement,h.last);h.emit('keydown',{key:'Tab'});assert.equal(h.document.activeElement,pillButton);
 h.emitFocus(pillButton);assert.equal(h.document.activeElement,pillButton);
 session.release();assert.equal(h.document.activeElement,h.trigger);
});

for(const consume of ['preventDefault','stopPropagation','composition','unhandled'])test(`Capture Escape preserves descendant ${consume} ordering`,()=>{
 const h=page();let closes=0,descendantCalls=0;
 const context={...h.globals,record(){},dialogRef:{current:h.panel},closeRef:{current:h.first},focusScopeRef:{current:null},initialMode:'photo',returnFocus:{trigger:h.trigger},postingRef:{current:false},takingPhotoRef:{current:false},closeDraftRef:{current(){closes++;}},lockBodyScroll:()=>()=>{},openModalFocus:h.lib.openModalFocus};
 const effect=vm.runInNewContext(ts.transpileModule(`(${cameraEffect})`,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText,context),release=effect();h.frame();
 try{
  h.dispatchKey({key:'Escape',isComposing:consume==='composition'},event=>{descendantCalls++;if(consume==='preventDefault')event.preventDefault();if(consume==='stopPropagation')event.stopPropagation();});
  assert.equal(descendantCalls,1,'descendant runs before capture dismissal');
  assert.equal(closes,consume==='unhandled'?1:0);
  assert.equal(h.main.inert,true,'scope stays locked until caller closes');
  h.dispatchKey({key:'Tab',shiftKey:true});assert.equal(h.document.activeElement,h.last,'Tab containment remains capture-phase');
 }finally{release();}
 assert.equal(h.main.inert,false);assert.equal(h.document.activeElement,h.trigger);
});

test('notice host uses a rendered modal before its focus effect registers without moving focus',()=>{
 const h=page();h.panel.setAttribute('role','dialog');h.panel.setAttribute('aria-modal',true);
 assert.equal(h.lib.activeModalPanel(),h.panel);assert.equal(h.document.activeElement,h.trigger);
 const session=h.lib.openModalFocus(h.panel,{trigger:h.trigger,boundary:h.portal,onDismiss(){}});
 const inner=new h.Element('div',h.panel,{role:'dialog','aria-modal':true});
 assert.equal(h.lib.activeModalPanel(),inner,'new inner modal is the announcement boundary before registration');
 assert.equal(h.document.activeElement,h.trigger,'host lookup does not change focus');
 inner.visible=false;assert.equal(h.lib.activeModalPanel(),h.panel,'hidden inner dialog is not a notice host');
 session.release();h.panel.connected=false;assert.equal(h.lib.activeModalPanel(),null);
});
