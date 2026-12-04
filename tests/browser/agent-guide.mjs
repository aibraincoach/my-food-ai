// Run only through the owned #1190 disposable stack. No production or models.
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
const app=process.env.APP_URL,api=process.env.API_URL,out=process.env.MFA_BROWSER_OUT,engine=process.env.ONLY_ENGINE;
assert.ok([app,api].every(value=>['127.0.0.1','localhost'].includes(new URL(value).hostname)));
assert.ok(['chromium','webkit'].includes(engine));
const {chromium,webkit}=await import('/tmp/mfa-f62-browser/node_modules/playwright/index.mjs');
const report={engine,pass:false,cases:[]},examples=[];let browser,context;
function normalize(value,ids=new Map()){
 if(Array.isArray(value))return value.map(item=>normalize(item,ids));
 if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([key,item])=>[key,normalize(item,ids)]));
 if(typeof value==='string'&&/^[a-f0-9]{8}-[a-f0-9-]{27}$/i.test(value)){if(!ids.has(value))ids.set(value,`${String(ids.size+1).padStart(8,'0')}-1111-4111-8111-111111111111`);return ids.get(value);}
 if(typeof value==='string'&&/^\d{4}-\d{2}-\d{2}T\d/.test(value))return'2026-11-22T08:00:00.000Z';
 return value;
}
async function rpc(token,name,args,id){
 const request={jsonrpc:'2.0',id,method:'tools/call',params:{name,arguments:args}};
 const response=await fetch(app+'/mcp',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(request)});
 assert.equal(response.status,200,'MCP '+name+' HTTP status');const body=await response.json();assert.ok(!body.result?.isError,'MCP '+name+' must succeed');
 const data=JSON.parse(body.result.content[0].text);return{request,response:{...body,result:{...body.result,content:[{type:'text',text:data}]}},data};
}
try{
 browser=await(engine==='webkit'?webkit:chromium).launch({headless:true,...(engine==='chromium'?{executablePath:'/home/opc/.cache/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-linux-arm64/chrome-headless-shell',args:['--no-sandbox','--disable-gpu','--renderer-process-limit=1','--js-flags=--max-old-space-size=80']}:{executablePath:'/ms-playwright/webkit-2388/pw_run.sh'})});report.version=browser.version();
 for(const locale of ['en','ja']){
  const messages=JSON.parse(await fs.readFile(out+'/'+locale+'.json','utf8')).agents;
  const fixtureResponse=await fetch(api+'/__fixture/new',{method:'POST'});assert.equal(fixtureResponse.status,200);const fixture=await fixtureResponse.json();
  context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block',...(engine==='chromium'?{permissions:['clipboard-read','clipboard-write']}:{})});
  await context.addCookies([...fixture.cookies.map(cookie=>({...cookie,url:app,sameSite:'Lax'})),{name:'lang',value:locale,url:app}]);
  const page=await context.newPage();page.setDefaultTimeout(10000);
  await page.route(url=>!['127.0.0.1','localhost'].includes(url.hostname)&&!['data:','blob:'].includes(url.protocol),route=>route.abort());
  await page.goto(app+'/profile/agents/new');await page.getByRole('link',{name:messages.guideLink,exact:true}).waitFor();
  await page.locator('#agent-name').fill('Local guide test');await page.getByRole('button',{name:messages.createToken,exact:true}).click();
  const tokenField=page.getByRole('textbox',{name:messages.agentToken,exact:true});await tokenField.waitFor();const token=await tokenField.inputValue();assert.match(token,/^mfa_live_[A-Za-z0-9]{32}$/);
  const instruction=page.getByRole('textbox',{name:messages.connectionInstruction,exact:true});await instruction.waitFor();
  const expected=messages.connectionLine.replace('{endpoint}',app+'/mcp').replace('{token}',token).replace('{guide}',app+'/agents/guide');assert.ok((await instruction.inputValue())===expected,'Connection instruction equals the adopted copy');
  const popupPromise=page.waitForEvent('popup');await page.getByRole('link',{name:messages.guideLink,exact:true}).click();const popup=await popupPromise;await popup.waitForLoadState();assert.equal(new URL(popup.url()).pathname,'/agents/guide');await popup.close();assert.ok((await tokenField.inputValue())===token,'Guide link preserves the one-time screen');
  await page.getByRole('button',{name:messages.copyConnection,exact:true}).click();
  // A trusted native paste reads the real clipboard without replacing either
  // clipboard method or relying on engine-specific script-read permissions.
  await page.evaluate(()=>{const input=document.createElement('textarea');input.id='fixture-paste-clipboard';input.setAttribute('aria-label','Local clipboard paste check');document.body.append(input);});
  const paste=page.locator('#fixture-paste-clipboard');await paste.focus();await page.keyboard.press('Control+V');
  await page.waitForFunction(()=>Boolean(document.querySelector('#fixture-paste-clipboard')?.value),null,{timeout:2000});
  assert.ok((await paste.inputValue())===expected,'Native clipboard paste contains the full instruction');
  await paste.evaluate(element=>element.remove());
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'No horizontal page overflow');
  await page.screenshot({path:out+'/'+engine+'-'+locale+'-connection.png',mask:[page.locator('textarea'),page.getByText(messages.connectionHeader.replace('{token}',token),{exact:true})]});
  if(locale==='en'){
   const ids=new Map();
   const logged=await rpc(token,'log_meal',{caption:'coffee',eaten_at:'2026-11-22T08:00:00.000Z'},1),listed=await rpc(token,'list_meals',{limit:1},2),read=await rpc(token,'get_meal',{id:logged.data.id},3),corrected=await rpc(token,'correct_meal',{id:logged.data.id,text:'It was black coffee.'},4);
   for(const record of [logged,listed,read,corrected]){const item=normalize({request:record.request,response:record.response},ids);for(const content of item.response.result.content)content.text=JSON.stringify(content.text);examples.push(item);}
  }
  await page.getByRole('button',{name:messages.done,exact:true}).click();await page.waitForURL('**/profile/agents');
  const placeholder=page.getByRole('textbox',{name:messages.connectionInstruction,exact:true});await placeholder.waitFor();assert.ok((await placeholder.inputValue()).includes('Bearer <token>'));assert.ok(!(await placeholder.inputValue()).includes(token));
  report.cases.push({locale,create:true,address:true,header:true,copyNative:true,guideKeepsToken:true,listPlaceholder:true,noOverflow:true});await context.close();context=null;
 }
 const signedOut=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'}),guide=await signedOut.newPage();
 await guide.goto(app+'/agents/guide');await guide.getByRole('heading',{name:'Connect an agent',exact:true}).waitFor();assert.equal(new URL(guide.url()).pathname,'/agents/guide');assert.equal(await guide.locator('article').getAttribute('lang'),'en');
 const markdown=await signedOut.request.get(app+'/agents/guide.md');assert.equal(markdown.status(),200);assert.match(markdown.headers()['content-type'],/^text\/markdown/);assert.equal(await markdown.text(),await fs.readFile(out+'/guide.md','utf8'));assert.doesNotMatch(await guide.content(),/mfa_live_[A-Za-z0-9]{8,}/);
 await guide.screenshot({path:out+'/'+engine+'-public-guide.png'});await signedOut.close();report.cases.push({signedOutGuide:true,markdownSourceEqual:true,publicOutputHasNoToken:true});
 await fs.writeFile(out+'/examples.json',JSON.stringify(examples,null,2)+'\n');report.pass=true;
}catch(error){report.error=String(error.stack??error.message).replace(/mfa_live_[A-Za-z0-9]{32}/g,'[local test token redacted]');process.exitCode=1;}finally{await context?.close();await browser?.close();await fs.writeFile(out+'/'+engine+'.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report));}
