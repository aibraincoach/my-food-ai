import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

test('sign-up collects credentials before showing the separate handle step', () => {
  const source=readFileSync(new URL('../src/app/(auth)/_components/SignUpForm.tsx',import.meta.url),'utf8');
  const exports={};
  let handleStep=false, requests=0;
  const jsx=(type,props)=>({type,props});
  const modules={
    'react/jsx-runtime':{jsx,jsxs:jsx},
    react:{
      useState:()=>[handleStep,value=>{handleStep=value;}],
      useRef:()=>({current:{reportValidity:()=>true}}),useEffect(){},
      useActionState:(_action,initial)=>[initial,()=>{requests++;},false],
    },
    'next-intl':{useTranslations:()=>key=>key},
    '@/lib/auth/actions':{},'@/lib/auth/handle':{HANDLE_MAX_LENGTH:30},
    '@/components/HCaptcha':{default:'captcha'},'@/components/ui/ActionButton':{ActionButton:'button'},
    './AuthField':{AuthField:'field'},'./AuthPieces':{AuthHeader:'heading',AuthErrorBanner:'alert'},
  };
  vm.runInNewContext(ts.transpileModule(source,{compilerOptions:{
    module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022,
  }}).outputText,{exports,require:name=>modules[name]});
  const nodes=node=>Array.isArray(node)?node.flatMap(nodes):node?.props?[node,...nodes(node.props.children)]:[];
  const render=()=>nodes(exports.default({returnTo:'/people/alice'}));
  const first=render();
  assert.deepEqual(first.filter(node=>node.type==='field').map(node=>node.props.name),['email','password']);
  assert.equal(first.find(node=>node.type==='heading').props.title,'createYourAccount');
  first.find(node=>node.type==='button').props.onClick();
  assert.equal(requests,0);
  const second=render();
  assert.equal(second.find(node=>node.type==='heading').props.title,'chooseHandle');
  assert.equal(second.find(node=>node.type==='field'&&node.props.name==='handle').props.help,'handleHelp');
  assert.equal(second.find(node=>node.type==='div').props.className,'hidden');
  assert.equal(second.find(node=>node.type==='input').props.value,'/people/alice');
  assert.equal(second.find(node=>node.type==='button').props.type,'submit');
});

test('step 2 creates the account, so the hCaptcha notice and joining agreement stay on both steps', () => {
  const page = readFileSync(new URL('../src/app/(auth)/sign-up/page.tsx', import.meta.url), 'utf8');
  const form = readFileSync(new URL('../src/app/(auth)/_components/SignUpForm.tsx', import.meta.url), 'utf8');
  assert.match(page, /notices=\{<footer[^]*<HCaptchaNotice\/>[^]*<JoiningAgreement\/>[^]*<\/footer>\}/);
  assert.doesNotMatch(page, /accountLink=\{[^}]*HCaptchaNotice/);
  assert.match(form, /\{!chooseHandle&&accountLink\}/);
  assert.match(form, /\{notices\}/);
  assert.doesNotMatch(form, /!chooseHandle&&notices/);
});

test('the reset page keeps its way back to sign-in (kept from main; a home-screen app has no browser back)', () => {
  const page = readFileSync(new URL('../src/app/(auth)/reset-password/page.tsx', import.meta.url), 'utf8');
  assert.match(page, /<AuthBackRow href="\/sign-in">\{t\('signIn'\)\}<\/AuthBackRow>/);
});
