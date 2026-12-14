import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

function harness(){
  const source=readFileSync(new URL('../src/app/(auth)/_components/SignUpForm.tsx',import.meta.url),'utf8');
  const exports={};
  class Input{}
  let requests=0, cursor=0, pending=false;
  const h={actionState:null,action:null,get requests(){return requests;},setPending(v){pending=v;}};
  const slots=[];
  const inputs={email:{value:'a@b.c'},password:{value:'secret-typed'},handle:{value:''}};
  const jsx=(type,props)=>({type,props});
  const modules={
    'react/jsx-runtime':{jsx,jsxs:jsx},
    react:{
      useState:value=>{const i=cursor++;if(!(i in slots))slots[i]=value;return [slots[i],next=>{slots[i]=next;}];},
      useRef:()=>({current:{reportValidity:()=>true,querySelector:selector=>inputs[selector.match(/name="(\w+)"/)?.[1]]}}),useEffect(){},
      useActionState:(action,initial)=>{h.action=action;return [h.actionState??initial,()=>{requests++;},pending];},
      startTransition:run=>run(),
    },
    'next-intl':{useTranslations:()=>key=>key},
    '@/lib/auth/actions':{signUp:(...args)=>h.signUp(...args)},'@/lib/auth/handle':{HANDLE_MAX_LENGTH:30},
    '@/components/HCaptcha':{default:'captcha'},'@/components/ui/ActionButton':{ActionButton:'button'},
    './AuthField':{AuthField:'field'},'./AuthPieces':{AuthHeader:'heading',AuthErrorBanner:'alert',AuthBackRow:'back'},
  };
  vm.runInNewContext(ts.transpileModule(source,{compilerOptions:{
    module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022,
  }}).outputText,{exports,require:name=>modules[name],HTMLInputElement:Input});
  const nodes=node=>Array.isArray(node)?node.flatMap(nodes):node?.props?[node,...nodes(node.props.children)]:[];
  const render=()=>{cursor=0;return nodes(exports.default({returnTo:'/people/alice',notices:{type:'notices',props:{}}}));};
  return Object.assign(h,{exports,inputs,slots,Input,render,nodes});
}

test('sign-up collects credentials before showing the separate handle step', () => {
  const h=harness(),{inputs,slots,Input,render}=h;
  const first=render();
  assert.equal(first.some(node=>node.type==='back'),false,'step 1 has no back row');
  assert.deepEqual(first.filter(node=>node.type==='field').map(node=>node.props.name),['email','password']);
  assert.equal(first.find(node=>node.type==='heading').props.title,'createYourAccount');
  first.find(node=>node.type==='button').props.onClick();
  assert.equal(h.requests,0);
  const second=render();
  assert.equal(second.find(node=>node.type==='heading').props.title,'chooseHandle');
  assert.equal(second.find(node=>node.type==='field'&&node.props.name==='handle').props.help,'handleHelp');
  assert.equal(second.find(node=>node.type==='div').props.className,'hidden');
  assert.equal(second.find(node=>node.type==='input').props.value,'/people/alice');
  assert.equal(second.find(node=>node.type==='button').props.type,'submit');
  // Step 2's back row returns to step 1 with the email and agreement, and sends nothing.
  const back=second.find(node=>node.type==='back');
  assert.equal(back.props.children,'back');
  back.props.onClick();
  // Back keeps the email and empties the password (PM, Dec 14).
  assert.equal(inputs.email.value,'a@b.c');
  assert.equal(inputs.password.value,'');
  const again=render();
  assert.equal(h.requests,0);
  assert.equal(again.find(node=>node.type==='heading').props.title,'createYourAccount');
  assert.deepEqual(again.filter(node=>node.type==='field').map(node=>node.props.name),['email','password']);
  assert.notEqual(again.find(node=>node.type==='div').props.className,'hidden');
  assert.ok(again.some(node=>node.type==='notices'),'the agreement stays');
  assert.equal(again.some(node=>node.type==='back'),false);
  const form=()=>render().find(node=>node.type==='form');
  // Enter that confirms a Japanese IME candidate does not advance.
  let prevented=0;const enter=composing=>({key:'Enter',nativeEvent:{isComposing:composing},target:new Input(),preventDefault(){prevented++;}});
  form().props.onKeyDown(enter(true));
  // Safari confirms a conversion with isComposing false and keyCode 229.
  form().props.onKeyDown({...enter(false),nativeEvent:{isComposing:false,keyCode:229}});
  assert.equal(render().find(node=>node.type==='heading').props.title,'createYourAccount');
  assert.equal(prevented,0);
  form().props.onKeyDown(enter(false));
  assert.equal(render().find(node=>node.type==='heading').props.title,'chooseHandle');
  // A typed handle survives going back and returning.
  render().find(node=>node.type==='field'&&node.props.name==='handle').props.onChange({currentTarget:{value:'sora'}});
  render().find(node=>node.type==='back').props.onClick();
  render().find(node=>node.type==='button').props.onClick();
  assert.equal(render().find(node=>node.type==='field'&&node.props.name==='handle').props.defaultValue,'sora');
  // While the account is being created, back does nothing.
  h.setPending(true);render().find(node=>node.type==='back').props.onClick();h.setPending(false);
  assert.equal(render().find(node=>node.type==='heading').props.title,'chooseHandle');
  // A non-handle error shows on the step it returns to, and is gone after moving on.
  render().find(node=>node.type==='back').props.onClick();
  h.actionState={error:'Email in use',email:'a@b.c',handle:'sora',handleError:null};
  assert.ok(render().some(node=>node.type==='alert'),'the error shows where it was returned');
  render().find(node=>node.type==='button').props.onClick();
  assert.equal(render().some(node=>node.type==='alert'),false,'an old error does not follow onto step 2');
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

test('a returned error takes the person back to the step whose field it names', async () => {
  const h=harness();
  const results=[{error:'Email in use',email:'a@b.c',handle:'sora',handleError:null},{error:null,email:'a@b.c',handle:'sora',handleError:'Handle taken'}];
  h.signUp=async()=>results.shift();
  const title=()=>h.render().find(node=>node.type==='heading').props.title;
  h.render().find(node=>node.type==='button').props.onClick();
  assert.equal(title(),'chooseHandle');
  // An email or password error returns to step 1, where that field is.
  await h.action({},new FormData());
  assert.equal(title(),'createYourAccount');
  h.render().find(node=>node.type==='button').props.onClick();
  assert.equal(title(),'chooseHandle');
  // A handle error stays on step 2.
  await h.action({},new FormData());
  assert.equal(title(),'chooseHandle');
});
