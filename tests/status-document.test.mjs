import test from 'node:test';
import assert from 'node:assert/strict';
import {statusDocument} from '../src/lib/auth/status-document.ts';
for(const status of [404,503])for(const locale of ['en','ja'])test(`SSR ${locale} status ${status} owns code and existing private localized props`,()=>{
 const headers=new Map(),res={statusCode:200,setHeader:(key,value)=>headers.set(key,value)};
 const {props}=statusDocument({req:{headers:{'x-mfa-shell-locale':locale,'accept-language':'fr'},cookies:{lang:locale==='ja'?'en':'ja'}},res},status);
 assert.equal(res.statusCode,status);assert.equal(headers.get('Cache-Control'),'private, no-store');assert.equal(props.locale,locale);
 assert.equal(props.messages.errors.notFound,locale==='ja'?'このページは存在しません。':'This page does not exist.');
 assert.ok(props.messages.errors.pageFailure);assert.ok(props.messages.errors.tryAgain);
});
test('invalid shell locale does not reach document props and valid cookie wins language fallback',()=>{
 const context={req:{headers:{'x-mfa-shell-locale':'PRIVATE','accept-language':'en'},cookies:{lang:'ja'}},res:{setHeader(){}}};
 assert.equal(statusDocument(context,404).props.locale,'ja');
 context.req.cookies.lang='PRIVATE';assert.equal(statusDocument(context,503).props.locale,'en');
});
