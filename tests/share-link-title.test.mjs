import {mealShareTitle} from '../src/lib/sharing/share.ts';
import test from'node:test';import assert from'node:assert/strict';import vm from'node:vm';import{readFileSync}from'node:fs';import ts from'typescript';
const code=ts.transpileModule(readFileSync(new URL('../src/app/s/[secret]/page.tsx',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText;
function fixture(caption,names){const jsx=(type,props)=>({type,props}),exports={},meal={id:'meal',caption,items:names.map(name=>({name})),photos:[],show_name:false,eaten_at:'2026-12-06T12:00:00Z'};vm.runInNewContext(code,{exports,Request,require(name){
 if(name==='react')return{cache:fn=>fn,Suspense:'suspense'};
 if(name==='react/jsx-runtime')return{jsx,jsxs:jsx};
 if(name==='next/headers')return{headers:async()=>({get:()=> 'checked'})};
 if(name==='next/server')return{connection:async()=>{}};
 if(name==='next/navigation')return{notFound(){throw Error('not found')}};
 if(name==='next-intl/server')return{getLocale:async()=> 'en',getTranslations:async()=>key=>key};
 if(name==='@/lib/sharing/link-read')return{readLinkMeal:async()=>({status:200,meal})};
 if(name==='@/lib/sharing/capability')return{validShareSecret:()=>true,shareSecretHash:async()=> 'checked'};
 if(name==='@/lib/sharing/share')return{mealShareTitle};
 if(name==='@/lib/brand')return{APP_NAME:'No Excuses Food App',publicAppUrl:path=>'https://noexcusesfoodapp.tech'+path};
 if(name==='@/components/ResultsCard')return{ResultsCard:'nutrition-card'};
 if(name==='@/lib/pipeline/card-data')return{cardDataFromRow:()=>({})};
 throw Error(name);
 }});return exports;}
async function expand(node){if(node==null||typeof node!=='object')return node;if(Array.isArray(node))return Promise.all(node.map(expand));if(typeof node.type==='function')return expand(await node.type(node.props));return{...node,props:{...node.props,children:await expand(node.props?.children)}};}
function nodes(node){if(!node||typeof node!=='object')return[];if(Array.isArray(node))return node.flatMap(nodes);return[node,...nodes(node.props?.children)];}
for(const [caption,names,wanted]of[['',[],'No Excuses Food App'],[' ',['',' '],'No Excuses Food App'],['',['Rice'],'Rice']])test(`redacted caption yields nonempty page and OG title: ${JSON.stringify(names)}`,async()=>{const page=fixture(caption,names),params=Promise.resolve({secret:'testsecret'}),metadata=await page.generateMetadata({params});assert.equal(metadata.title,wanted);assert.equal(metadata.openGraph.title,wanted);assert.equal(metadata.twitter.title,wanted);const tree=await expand(page.default({params}));assert.equal(nodes(tree).find(n=>n.type==='h1').props.children,wanted);});
