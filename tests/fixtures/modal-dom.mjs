import vm from 'node:vm';
import ts from 'typescript';
import {readFileSync} from 'node:fs';
export const compile=path=>ts.transpileModule(readFileSync(new URL(path,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
export function modalDOM(){
 const listeners=new Map(),frames=new Map();let next=0;
 const listen=(target,type,fn,capture=false)=>{const key=target+type+Boolean(capture);let set=listeners.get(key);if(!set)listeners.set(key,set=new Set());set.add(fn);};
 const unlisten=(target,type,fn,capture=false)=>listeners.get(target+type+Boolean(capture))?.delete(fn);
 const emitPhase=(target,type,event,capture)=>{for(const fn of [...listeners.get(target+type+capture)??[]])fn(event);};
 const prepare=event=>{event.preventDefault??=()=>{event.defaultPrevented=true;};event.stopPropagation??=()=>{event.propagationStopped=true;};return event;};
 const emit=(target,type,event={})=>{prepare(event);emitPhase(target,type,event,true);if(!event.propagationStopped)emitPhase(target,type,event,false);return event;};
 const dispatchKey=(event,descendant=()=>{})=>{prepare(event);emitPhase('window','keydown',event,true);if(!event.propagationStopped){descendant(event);if(!event.propagationStopped)emitPhase('window','keydown',event,false);}return event;};
 class Element {
  constructor(tag='div',parent=null,attrs={}){this.tag=tag;this.parentElement=parent;this.children=[];parent?.children.push(this);this.attrs={...attrs};this.inert=false;this.disabled=false;this.visible=true;this.connected=true;this.focusCalls=[];this.style={};}
  get isConnected(){return this.connected&&(!this.parentElement||this.parentElement.isConnected);}
  get tabIndex(){return this.hasAttribute('tabindex')?Number(this.attrs.tabindex):['button','summary','a','input','textarea','select'].includes(this.tag)?0:-1;}
  matches(selector){return selector.split(',').some(s=>{s=s.trim();if(s===':disabled')return this.disabled;if(s==='[inert]')return this.inert;if(s==='[hidden]')return this.hasAttribute('hidden');if(s==='[tabindex]')return this.hasAttribute('tabindex');if(s==='[role="heading"]')return this.attrs.role==='heading';if(s==='[role="dialog"][aria-modal="true"]')return this.attrs.role==='dialog'&&this.attrs['aria-modal']===true;if(s.startsWith('[data-'))return this.hasAttribute(s.slice(1,-1));if(s==='nav[data-pill]')return this.tag==='nav'&&this.hasAttribute('data-pill');if(s==='[autofocus]')return this.hasAttribute('autofocus');if(s.includes('a[href]'))return this.tag==='a'&&this.hasAttribute('href');return this.tag===s.split(':')[0]&&!this.disabled&&!(s.includes('[type="file"]')&&this.attrs.type==='file');});}
  closest(s){if(this.matches(s))return this;let parent=this.parentElement;while(parent){if(parent.matches(s))return parent;parent=parent.parentElement;}return null;}
  querySelectorAll(s){if(s==='nav[data-pill] a,nav[data-pill] button')return this.all().filter(n=>['a','button'].includes(n.tag)&&n.closest('nav[data-pill]'));if(s==='main h1,main [role="heading"],h1')return this.all().filter(n=>n.tag==='h1'||n.attrs.role==='heading'&&n.closest('main'));return this.all().filter(n=>n.matches(s));}
  all(){return this.children.flatMap(c=>[c,...c.all()]);}
  querySelector(s){return this.querySelectorAll(s)[0]??null;}
  contains(n){return n===this||this.children.some(c=>c.contains(n));}
  getClientRects(){return this.visible&&this.isConnected?[{}]:[];}
  getAttribute(n){return this.hasAttribute(n)?this.attrs[n]:null;}
  hasAttribute(n){return Object.hasOwn(this.attrs,n);}
  setAttribute(n,v){this.attrs[n]=v;}
  removeAttribute(n){delete this.attrs[n];}
  addEventListener(type,fn,opts){if(type==='blur')this.onBlur=()=>{fn();if(opts?.once)this.onBlur=null;};}
  focus(options){this.focusCalls.push(options);if(this.inert||this.closest('[inert]')||!this.visible||!this.isConnected||this.disabled||this.tabIndex<0&&!this.hasAttribute('tabindex'))return;const old=document.activeElement;document.activeElement=this;if(old!==this)old?.onBlur?.();emit('document','focusin',{target:this});}
 }
 const html=new Element('html'),body=new Element('body',html),document={documentElement:html,body,activeElement:body,querySelector:s=>html.querySelector(s),querySelectorAll:s=>html.querySelectorAll(s),getElementById:id=>html.all().find(n=>n.attrs.id===id)??null,addEventListener:(...a)=>listen('document',...a),removeEventListener:(...a)=>unlisten('document',...a)};
 const window={addEventListener:(...a)=>listen('window',...a),removeEventListener:(...a)=>unlisten('window',...a)};
 const globals={document,window,HTMLElement:Element,getComputedStyle:n=>({visibility:n.visible?'visible':'hidden'}),requestAnimationFrame:fn=>{const id=++next;frames.set(id,fn);return id;},cancelAnimationFrame:id=>frames.delete(id)};
 const exports={};vm.runInNewContext(compile('../../src/lib/ui/modal.ts'),{exports,...globals});
 return{Element,document,window,globals,lib:exports,dispatchKey,emit:(type,event)=>emit('window',type,event),emitFocus:target=>emit('document','focusin',{target}),frame(){const pending=[...frames.values()];frames.clear();for(const fn of pending)fn();}};
}
