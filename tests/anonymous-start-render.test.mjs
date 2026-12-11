import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {startAnonymousMeal,AnonymousStartFailure} from '../src/lib/auth/anonymous-start.ts';
const compiled=ts.transpileModule(fs.readFileSync('src/components/social/StartFirstMeal.tsx','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
const nodes=value=>!value||typeof value!=='object'?[]:Array.isArray(value)?value.flatMap(nodes):[value,...nodes(value.props?.children)];
function fixture({existing=false,error=null}={}){
 const cells=[],calls=[],navigation=[],exports={};let index=0;
 const user={id:'guest',is_anonymous:true};
 const auth={getSession:async()=>({data:{session:existing?{user}:null},error:null}),getUser:async()=>({data:{user},error:null}),signInAnonymously:async input=>{calls.push(input);return{data:{user,session:{user}},error};}};
 const jsx=(type,props)=>typeof type==='function'?type(props):({type,props});
 const deps={'react':{useState:initial=>{const at=index++;if(!(at in cells))cells[at]=initial;return[cells[at],value=>{cells[at]=value;}];}},'react/jsx-runtime':{jsx,jsxs:jsx},'next/navigation':{useRouter:()=>({push:value=>navigation.push(value),refresh:()=>navigation.push('refresh')})},'next-intl':{useTranslations:()=>key=>key},'@/components/HCaptcha':{default:'captcha'},'@/components/ui/Icon':{Icon:'icon'},'@/lib/supabase/client':{createClient:()=>({auth})},'@/lib/auth/anonymous-start':{startAnonymousMeal,AnonymousStartFailure}};
 vm.runInNewContext(compiled,{exports,process:{env:{NEXT_PUBLIC_HCAPTCHA_SITE_KEY:'public-key'}},require:name=>{assert.ok(name in deps,name);return deps[name];}});
 const render=()=>{index=0;return exports.default({label:'Get started'});};
 return{calls,navigation,render,async submit(token='verified-captcha'){const form=new FormData();form.set('h-captcha-response',token);await render().props.action(form);return render();}};
}
test('drawn start action uses verified CAPTCHA through actual identity helper and opens first capture',async()=>{
 const f=fixture(),tree=await f.submit();assert.deepEqual(f.calls,[{options:{captchaToken:'verified-captcha'}}]);assert.deepEqual(f.navigation,['/first-meal','refresh']);assert.equal(nodes(tree).find(node=>node.type==='button').props.disabled,true);
});
test('existing anonymous identity resumes without issuance or signup navigation',async()=>{
 const f=fixture({existing:true});await f.submit();assert.equal(f.calls.length,0);assert.deepEqual(f.navigation,['/?view=mine','refresh']);
});
test('missing CAPTCHA and refused issuance stay visible without signup fallback',async()=>{
 for(const [args,token,key]of [[{},'','checkFailure'],[{error:{status:429}},'verified-captcha','tooManyRequests'],[{error:{status:503}},'verified-captcha','guestStartFailure']]){
  const f=fixture(args),tree=await f.submit(token);assert.deepEqual(f.navigation,[]);assert.equal(nodes(tree).find(node=>node.props?.role==='alert').props.children,key);assert.equal(nodes(tree).find(node=>node.type==='button').props.disabled,false);
 }
});
