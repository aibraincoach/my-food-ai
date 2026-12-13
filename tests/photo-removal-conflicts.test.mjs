import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
function harness(locale,notEaten){
 const messages=JSON.parse(readFileSync(new URL(`../messages/${locale}.json`,import.meta.url),'utf8'));
 const slots=[];let cursor=0,calls=0,closed=0;
 const jsx=(type,props)=>({type,props}),Sheet=()=>null;
 const hooks={useState(value){const i=cursor++;slots[i]??={value};return[slots[i].value,value=>{slots[i].value=value;}];},useRef(value){const i=cursor++;return slots[i]??={current:value};}};
 const exports={};const imports={react:hooks,'react/jsx-runtime':{jsx,jsxs:jsx},'next-intl':{useTranslations:section=>key=>messages[section][key]},'next/navigation':{useRouter:()=>({refresh(){}})},'@/components/ui/Sheet':{Sheet}};
 vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/components/PhotoRemoval.tsx',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText,{exports,require:name=>{assert.ok(imports[name],name);return imports[name];},fetch:async(_url,init)=>{calls++;assert.equal(init.method,'DELETE');return new Response(null,{status:409});},window:{dispatchEvent(){assert.fail('Conflicted deletion must not announce success');}},CustomEvent});
 const render=()=>{cursor=0;return exports.default({postId:'post',mediaId:'photo',notEaten,foodCount:2});};
 const nodes=node=>!node?[]:Array.isArray(node)?node.flatMap(nodes):typeof node==='object'?[node,...nodes(node.props?.children)]:[];
 return{render,nodes,messages,calls:()=>calls,closed:()=>closed,click:node=>node.props.onClick({stopPropagation(){},currentTarget:{closest:()=>({removeAttribute(){closed++;}})}}),Sheet};
}
for(const locale of ['en','ja'])for(const notEaten of [true,false])test(`${locale} ${notEaten?'leftovers conflict':'last food refusal'} uses accurate existing message`,async()=>{
 const h=harness(locale,notEaten);let nodes=h.nodes(h.render());h.click(nodes.find(node=>node.type==='button'));
 if(!notEaten){nodes=h.nodes(h.render());assert.equal(h.calls(),0,'food keeps existing confirmation');const confirm=nodes.find(node=>node.type==='button'&&node.props.children===h.messages.post.confirmPhotoRemovalAction);await confirm.props.onClick();}
 await new Promise(resolve=>setImmediate(resolve));nodes=h.nodes(h.render());
 const alerts=nodes.filter(node=>node.props?.role==='alert');
 const expected=h.messages.post[notEaten?'removePhotoFailedRetry':'lastFoodPhoto'];
 assert.ok(alerts.some(node=>node.props.children===expected));assert.equal(h.calls(),1);
 if(notEaten){assert.equal(h.closed(),0,'leftovers menu remains open so its conflict warning is visible');assert.equal(nodes.find(node=>node.type===h.Sheet).props.open,false,'leftovers needs no third confirmation tap');assert.ok(!alerts.some(node=>node.props.children===h.messages.post.lastFoodPhoto));}
});
