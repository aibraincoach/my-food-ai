import * as errorCodes from '../src/lib/auth/error-codes.ts';
import * as sharedReturn from '../src/lib/auth/shared-return.ts';
import test from 'node:test';import assert from 'node:assert/strict';import{readFileSync}from'node:fs';import vm from'node:vm';import ts from'typescript';import{createTranslator}from'next-intl';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const nodes=async tree=>{tree=await tree;if(!tree)return[];if(Array.isArray(tree))return(await Promise.all(tree.map(nodes))).flat();return typeof tree==='object'?[tree,...await nodes(tree.props?.children)]:[];};
const content=async tree=>{tree=await tree;if(tree==null)return'';if(Array.isArray(tree))return(await Promise.all(tree.map(content))).join('');return typeof tree==='object'?content(tree.props?.children):String(tree);};
for(const locale of['en','ja'])test(locale+' Sign in renders the working email form and no inactive provider controls',async()=>{
 const messages=JSON.parse(read('messages/'+locale+'.json'));let requests=0;
 const jsx=(type,props)=>typeof type==='function'?type(props):({type,props});
 const translate=namespace=>createTranslator({locale,namespace,messages,onError:e=>{throw e;},getMessageFallback:({error})=>{throw error;}});
 const dependencies={
  '@/lib/auth/error-codes':errorCodes,'@/lib/auth/shared-return':sharedReturn,
  'react/jsx-runtime':{jsx,jsxs:jsx},react:{Suspense:({children})=>children,useRef:value=>({current:value}),useState:value=>[value,()=>{}],useTransition:()=>[false,()=>{}]},
  'next-intl':{useTranslations:translate},'next-intl/server':{getTranslations:async namespace=>translate(namespace)},
  'next/server':{connection:async()=>{}},'next/navigation':{unstable_rethrow(){}},'next/link':{default:props=>({type:'a',props})},
  '@/components/legal/LegalLinks':{default:()=>null},
  '@/components/HCaptcha':{default:()=>null,HCaptchaNotice:()=>null},
  '@/components/ui/ActionButton':{ActionButton:props=>({type:'button',props})},
  '@/lib/auth/actions':{signIn:async()=>{requests++;}},
  './AuthField':{AuthField:props=>({type:'input',props})},
  './AuthPieces':{AuthErrorBanner:props=>({type:'div',props})},
  '../_components/AuthPieces':{AuthBrand:()=>null,AuthHeader:({title})=>({type:'h1',props:{children:title}})},
  '../_components/AuthShell':{AuthShell:({children})=>children},
 };
 const load=path=>{const exports={};vm.runInNewContext(ts.transpileModule(read(path),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText,{exports,require:name=>{assert.ok(name in dependencies,'Unexpected dependency '+name);return dependencies[name];},fetch:()=>{requests++;throw Error('No provider/network request during render');}});return exports.default;};
 dependencies['../_components/EmailSignInForm']={default:load('src/app/(auth)/_components/EmailSignInForm.tsx')};
 const Page=load('src/app/(auth)/sign-in/page.tsx'),tree=Page({searchParams:Promise.resolve({})}),all=await nodes(tree),text=await content(tree),buttons=all.filter(n=>n.type==='button');
 assert.equal(buttons.length,1);assert.equal(await content(buttons[0]),messages.auth.signIn);assert.equal(buttons[0].props.type,'submit');
 assert.deepEqual(all.filter(n=>n.type==='input').map(n=>n.props.name),['email','password']);
 assert.ok(all.some(n=>n.type==='a'&&n.props.href==='/sign-up'));assert.equal(requests,0);
 assert.doesNotMatch(text,/Coming soon|近日公開|Other sign-in methods|その他のサインイン方法|Apple|Google|Facebook|ChatGPT|LINE/);
 assert.ok(all.every(n=>!n.props?.['data-provider-mark']));
});
