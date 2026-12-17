import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

// Round 49: official example accounts show one Example mark and offer no way to follow.
const messages=locale=>JSON.parse(readFileSync(new URL(`../messages/${locale}.json`,import.meta.url),'utf8'));
const jsx=(type,props)=>({type,props});
// The closed unfollow confirmation is not a follow path.
const page=node=>!node?[]:Array.isArray(node)?node.flatMap(page):typeof node==='object'?(node.type==='Sheet'?[]:[node,...page(node.props?.children)]):[];
function load(path,deps){
 const exports={};
 const code=ts.transpileModule(readFileSync(new URL('../'+path,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
 vm.runInNewContext(code,{exports,require:name=>{assert.ok(name in deps,'Unexpected dependency '+name);return deps[name];}});
 return exports.default;
}
const intl=locale=>({useTranslations:namespace=>key=>key.split('.').reduce((v,k)=>v?.[k],messages(locale)[namespace])??key});

for(const locale of ['en','ja'])test(`${locale}: the mark reads as the drawn word and says "Example meal" to screen readers`,()=>{
 const Mark=load('src/components/social/ExampleMark.tsx',{'react/jsx-runtime':{jsx,jsxs:jsx},'next-intl':intl(locale)});
 const words=messages(locale).social;
 for(const [size,px] of [['card','text-[12px]'],['account','text-[13px]']]){
  const tree=Mark({size,subject:'meal'});
  assert.match(tree.props.className,new RegExp(px.replace(/[[\]]/g,'\\$&')));
  assert.match(tree.props.className,/h-\[22px\].*bg-card/);
  assert.doesNotMatch(tree.props.className,/red|accent|danger/,'a label, not a warning');
  const shown=Array.isArray(tree.props.children)?tree.props.children[0]:tree.props.children;
  assert.equal(shown.props['aria-hidden'],'true');assert.equal(shown.props.children,words.exampleMark);
  assert.equal(tree.props.role,'note');assert.equal(tree.props['aria-label'],words.exampleMarkLabel);
 }
 assert.deepEqual([words.exampleMark,words.exampleMarkLabel],locale==='en'?['Example','Example meal']:['例','例の食事']);
 const account=Mark({size:'account',subject:'account'});assert.equal(account.props['aria-label'],words.exampleAccountLabel);assert.equal((Array.isArray(account.props.children)?account.props.children[0]:account.props.children).props.children,words.exampleMark);
 assert.deepEqual([words.exampleMark,words.exampleAccountLabel],locale==='en'?['Example','Example account']:['例','例のアカウント']);
});

const profileDeps=locale=>({'react/jsx-runtime':{jsx,jsxs:jsx,Fragment:'fragment'},react:{useRef:v=>({current:v}),useState:v=>[v,()=>{}]},
 'next/link':{default:'Link'},'next/navigation':{useRouter:()=>({})},'next-intl':intl(locale),'@/components/Avatar':{default:'Avatar'},'@/components/MealShare':{ProfileShare:'ProfileShare'},'@/components/ui/profileAction':{profileActionClass:'profile-action'},
 '@/lib/auth/shared-return':{withSharedReturn:(a,b)=>a+'?'+b},'@/components/ui/ActionButton':{ActionButton:'ActionButton'},'@/lib/social/follow-name':{followNameKey:k=>'follow.'+(k||'request')},
 '@/components/ui/Button':{Button:'Button'},'@/components/ui/Sheet':{Sheet:'Sheet'},'./SocialFeed':{default:'SocialFeed'},'./ExampleMark':{default:'ExampleMark'}});
const person=example=>({display_name:null,handle:'sora.eats',avatar_url:null,followers:0,following:0,meals:3,follow_state:null,example});

for(const signedIn of [true,false])test(`an example account's profile has the mark and no follow path (${signedIn?'signed in':'signed out'}); a real one keeps Follow`,()=>{
 const Profile=load('src/components/social/PersonProfile.tsx',profileDeps('en'));
 const example=page(Profile({person:person(true),signedIn,cards:[],next:null}));
 assert.equal(example.filter(n=>n.type==='ExampleMark'&&n.props.size==='account').length,1);
 assert.equal(example.some(n=>n.type==='ActionButton'||n.type==='Button'||(n.type==='Link'&&String(n.props.href).startsWith('/welcome'))),false,'no Follow button and no request path');
 assert.ok(example.some(n=>n.type==='SocialFeed'),'the meals still show');
 const real=page(Profile({person:person(false),signedIn,cards:[],next:null}));
 assert.equal(real.some(n=>n.type==='ExampleMark'),false);
 assert.ok(real.some(n=>signedIn?n.type==='ActionButton':n.type==='Link'&&String(n.props.href).startsWith('/welcome')),'a real person keeps Follow');
});

test('people search shows the mark and no Follow button on an example account',()=>{
 const source=readFileSync(new URL('../src/components/social/PeopleSearch.tsx',import.meta.url),'utf8');
 assert.match(source,/\{person\.example&&<ExampleMark subject="account"\/>\}\{person\.handle!==ownHandle&&!person\.example&&<ActionButton/);
});

test('the follow route answers a refused follow (42501, an example account) with 403, not an outage',()=>{
 const route=readFileSync(new URL('../src/app/api/social/follow/route.ts',import.meta.url),'utf8');
 assert.match(route,/result\.error\.code==='42501'\?403/);
});
