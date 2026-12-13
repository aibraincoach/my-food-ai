// Run against the disposable app and an owned meal with three photos.
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {setTimeout as pause} from 'node:timers/promises';

const app=new URL(process.env.APP_URL);
const endpoint=new URL(process.env.PHOTO_SWIPE_BIDI);
const postId=process.env.PHOTO_SWIPE_POST_ID;
assert.equal(app.hostname,'127.0.0.1');
assert.equal(endpoint.hostname,'127.0.0.1');
assert.equal(endpoint.protocol,'ws:');
assert.equal(process.env.MFA_TEST_DISPOSABLE,'1');
assert.match(postId,/^[0-9a-f-]{36}$/i);
const cookies=JSON.parse(await readFile(process.env.TEST_SESSION_FILE,'utf8'));
assert.ok(cookies.length>0,'A disposable session is required');

const ws=new WebSocket(endpoint);
const pending=new Map();
let commandId=0, context;
const receipt={engine:'Firefox WebDriver BiDi touch input',cases:[],pass:false};
ws.addEventListener('message',event=>{
 const message=JSON.parse(event.data),entry=pending.get(message.id);
 if(!entry)return;
 pending.delete(message.id);
 clearTimeout(entry.timer);
 if(message.type==='error')entry.reject(Error(message.message));
 else entry.resolve(message.result);
});
const call=(method,params={})=>new Promise((resolve,reject)=>{
 const id=++commandId;
 const timer=setTimeout(()=>{pending.delete(id);reject(Error(`${method} timed out`));},20_000);
 pending.set(id,{resolve,reject,timer});
 ws.send(JSON.stringify({id,method,params}));
});
const unwrap=value=>value.type==='object'
 ?Object.fromEntries(value.value.map(([key,entry])=>[key,unwrap(entry)]))
 :value.value;
async function evaluate(expression){
 const result=await call('script.evaluate',{expression,target:{context},awaitPromise:true,resultOwnership:'none'});
 if(result.type==='exception')throw Error(result.exceptionDetails.text);
 return unwrap(result.result);
}
async function until(expression){
 const deadline=Date.now()+12_000;
 do {
  const value=await evaluate(expression);
  if(value)return value;
  await pause(100);
 } while(Date.now()<deadline);
 throw Error(`Browser condition did not settle: ${expression}`);
}
const pointerMove=(x,y,duration=0)=>({type:'pointerMove',origin:'viewport',x,y,duration});
const down={type:'pointerDown',button:0},up={type:'pointerUp',button:0};
const touchSource=(id,...actions)=>call('input.performActions',{context,actions:[
 {type:'pointer',id,parameters:{pointerType:'touch'},actions},
]});
const touch=(...actions)=>touchSource('meal-photo-test',...actions);
async function coordinates(selector){
 return until(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)return null;
  e.scrollIntoView({block:'center'});const {x,y,width,height}=e.getBoundingClientRect();
  const top=Math.max(y,0),bottom=Math.min(y+height,innerHeight);
  return width>0&&bottom-top>100?{left:Math.round(x+width*.24),right:Math.round(x+width*.76),
   mid:Math.round(x+width*.5),y:Math.round((top+bottom)/2)}:null;})()`);
}
async function tapButton(text,prefix=false){
 const point=await until(`(()=>{const e=[...document.querySelectorAll('button')].find(el=>{
  const label=el.textContent.trim();
  return !el.disabled&&el.getClientRects().length&&
   ${prefix?`label.startsWith(${JSON.stringify(text)})`:`label===${JSON.stringify(text)}`};
 });if(!e)return null;e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();
 return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)};})()`);
 await touch(pointerMove(point.x,point.y),down,up);
}

const frame='[data-photo-swipe-frame]';
const node=`document.querySelector(${JSON.stringify(frame)})`;
const image=`(()=>{const img=${node}?.querySelector('img');return img?.complete&&img.naturalWidth>0?img.getAttribute('src'):null;})()`;
const offset=`new DOMMatrix(getComputedStyle(${node}).transform).m41`;
const slide=`${node}?.dataset.slideKind`;
async function swipe(forward,follow=false){
 const {left,right,y}=await coordinates(frame);
 const start=forward?right:left,end=forward?left:right;
 await touch(pointerMove(start,y),down,pointerMove(Math.round((start+end)/2),y,160));
 if(follow)await until(`${offset}<0`);
 await touch(pointerMove(end,y,160),up);
 await until(`${offset}===0`);
}
const nextPhoto=previous=>until(`${image}&&${image}!==${JSON.stringify(previous)}&&${image}`);

async function checkView({name,path,width,height,modal}){
 await call('browsingContext.setViewport',{context,viewport:{width,height},devicePixelRatio:1});
 await call('browsingContext.navigate',{context,url:new URL(path,app).href,wait:'complete'});
 const first=await until(image);
 assert.equal(await evaluate(`Boolean(${node}.closest('.desktop-post-dialog'))`),modal);
 await swipe(false);
 assert.equal(await evaluate(image),first);
 const {left,right,y}=await coordinates(frame);
 const arrow=await until(`(()=>{const next=${node}.parentElement.querySelector('button[aria-label="Next slide"]');
  if(!next)return null;const r=next.getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)};})()`);
 await touch(pointerMove(right,y),down,pointerMove(left,y,160));
 await until(`${offset}<0`);
 await touchSource('meal-photo-second-finger',pointerMove(arrow.x,arrow.y),down);
 await until(`${offset}===0`);
 await touch(up);
 await touchSource('meal-photo-second-finger',pointerMove(arrow.x-70,arrow.y,160),up);
 assert.equal(await evaluate(image),first);
 receipt.cases.push(`${name}: a second touch on the next arrow cancels horizontal drag`);
 await swipe(true,true);
 const second=await nextPhoto(first);
 await swipe(true);
 const third=await nextPhoto(second);
 assert.notEqual(third,first);
 await swipe(true);
 await until(`${slide}==='card'`);
 assert.ok(await evaluate(`(()=>{const style=getComputedStyle(${node}.firstElementChild);
  return parseFloat(style.paddingLeft)>parseFloat(style.paddingTop)&&parseFloat(style.paddingRight)>parseFloat(style.paddingTop);
 })()`),'Results reserve space for the overlaid arrows');
 await swipe(true);
 assert.equal(await evaluate(slide),'card');
 for(const src of [third,second,first]){
  await swipe(false);
  await until(`${image}===${JSON.stringify(src)}`);
 }
 receipt.cases.push(`${name}: three photos and results in both directions, with finger tracking`);
 if(!modal){
  const {mid,y}=await coordinates(frame);
  const before=await evaluate('window.scrollY');
  await touch(pointerMove(mid,y),down,pointerMove(mid,y-120,240),up);
  await until(`window.scrollY>${before}`);
  assert.equal(await evaluate(image),first);
  receipt.cases.push(`${name}: vertical drag scrolls without changing photo`);
  await tapButton('Show all',true);
 }
 await tapButton('Add another item');
 await tapButton('Draw a box on the photo (optional)');
 const drawingFrame=await coordinates(frame);
 await touch(pointerMove(drawingFrame.left,drawingFrame.y-30),down,pointerMove(drawingFrame.right,drawingFrame.y+30,240));
 await until(`Boolean(${node}.querySelector('.pointer-events-none.absolute.rounded-field.border-2.border-text'))`);
 await touch(up);
 assert.equal(await evaluate(image),first);
 await until(`[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Draw a different box'&&b.getClientRects().length>0)`);
 receipt.cases.push(`${name}: drawing creates a box without changing photo`);
}

try{
 await new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>reject(Error('Firefox did not open a BiDi connection')),10_000);
  ws.addEventListener('open',()=>{clearTimeout(timer);resolve();},{once:true});
  ws.addEventListener('error',()=>{clearTimeout(timer);reject(Error('Firefox BiDi connection failed'));},{once:true});
 });
 await call('session.new',{capabilities:{alwaysMatch:{}}});
 ({context}=await call('browsingContext.create',{type:'tab'}));
 for(const {name,value,path,httpOnly} of cookies){
  await call('storage.setCookie',{partition:{type:'context',context},cookie:{
   name,value:{type:'string',value},domain:app.hostname,path:path||'/',sameSite:'lax',httpOnly:httpOnly===true,
  }});
 }
 await checkView({name:'phone detail',path:`/posts/${postId}`,width:390,height:844,modal:false});
 await checkView({name:'expanded desktop view',path:`/?view=mine&post=${postId}`,width:1280,height:900,modal:true});
 receipt.pass=true;
}catch(error){
 receipt.error=error.message;
 process.exitCode=1;
}finally{
 if(context){
  if(!receipt.pass&&process.env.PHOTO_SWIPE_SCREENSHOT){
   const screenshot=await call('browsingContext.captureScreenshot',{context}).catch(()=>null);
   if(screenshot)await writeFile(process.env.PHOTO_SWIPE_SCREENSHOT,Buffer.from(screenshot.data,'base64'),{mode:0o600});
  }
  await call('browsingContext.close',{context}).catch(()=>{});
 }
 ws.close();
 if(process.env.PHOTO_SWIPE_OUT)await writeFile(process.env.PHOTO_SWIPE_OUT,JSON.stringify(receipt,null,2));
 console.log(JSON.stringify(receipt));
}
