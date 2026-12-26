// #1738: one page to sign in or create an account. The app runs for real (APP_URL), its sign-in service is
// tests/fixtures/entry-service.mjs (ENTRY_SERVICE_URL). Made-up people only.
import assert from 'node:assert/strict';
const {chromium,firefox}=await import(process.env.MFA_PLAYWRIGHT_MODULE??'playwright');
const APP=process.env.APP_URL,SERVICE=process.env.ENTRY_SERVICE_URL,SHOTS=process.env.SHOTS,name=process.env.ONLY_ENGINE??'chromium';
const set=q=>fetch(SERVICE+'/set?'+q).then(r=>r.json()),only=process.env.ONLY?.split(',');
const browser=await {chromium,firefox}[name].launch();
const W={en:{enterEmail:'Enter your email address.',another:'Use a different email',changed:'Your password was changed.',title:'Sign in or create an account',email:'Email',password:'Password',go:'Continue',signIn:'Sign in',create:'Create account',toCreate:'Create an account',other:'Not you? Use another email',forgot:'Forgot password?',back:'Back',again:'Try again',mismatch:"That email and password don’t match. Try again, or reset your password.",notEmail:'Enter a valid email address.',short:'Use at least 8 characters for your password.',rule:'At least 8 characters.',taken:"We couldn’t finish creating your account. Try again.",down:"We couldn’t reach sign-in. Check your connection and try again.",many:'Too many attempts. Wait a moment, then try again.',newTitle:'Create your account',welcome:'Welcome',handle:'Choose a handle',ready:'Your account is ready.',out:'Sign out',as:'Signed in as '},
 ja:{enterEmail:'メールアドレスを入力してください。',another:'別のメールアドレスを使う',changed:'パスワードを変更しました。',title:'サインインまたはアカウント作成',email:'メールアドレス',password:'パスワード',go:'続ける',signIn:'サインイン',create:'アカウント作成',toCreate:'アカウントを作成',other:'別のメールアドレスを使う',forgot:'パスワードをお忘れですか？',back:'戻る',again:'もう一度試す',mismatch:'メールアドレスとパスワードが一致しません。もう一度お試しいただくか、パスワードをリセットしてください。',notEmail:'有効なメールアドレスを入力してください。',short:'パスワードは8文字以上にしてください。',rule:'8文字以上。',taken:'アカウントを作成できませんでした。もう一度お試しください。',down:'サーバーに接続できませんでした。通信環境を確認して、もう一度お試しください。',many:'試行回数が多すぎます。しばらく待ってから、もう一度お試しください。',newTitle:'アカウントの作成',welcome:'ようこそ',handle:'ハンドル名を選択',ready:'アカウントを作成しました。',out:'サインアウト',as:' でサインイン中'}};
const fails=[];let fresh=0;
async function part(title,options,run){
 if(process.env.ONLY_PART&&!new RegExp(process.env.ONLY_PART).test(title))return;
 if(only&&!only.some(word=>title.includes(word)))return;
 const {locale='en',width=390,height=844,early=false}=options,context=await browser.newContext({viewport:{width,height}});
 if(process.env.LOG)context.on('console',m=>{if(m.type()==='error')console.log('   log',m.text().slice(0,600));});
 await context.addCookies([{name:'lang',value:locale,url:APP}]);await set('');
 const page=await context.newPage(),t=W[locale];page.setDefaultTimeout(12000);
 // The page as it is before its script files have arrived.
 if(early)await context.route(/\/_next\/.*\.js/,route=>route.abort());
 const errors=[];page.on('pageerror',error=>errors.push(error.message));
 const by={email:()=>page.getByLabel(t.email,{exact:true}).filter({visible:true}),password:()=>page.getByLabel(t.password,{exact:true}).filter({visible:true}),press:text=>page.getByRole('button',{name:text,exact:true}).click(),heading:text=>page.waitForFunction(text=>document.querySelector('h1')?.textContent.replaceAll('\u200b','')===text,text),
  bar:text=>page.locator('[role="alert"]').filter({hasText:text}).waitFor(),shot:async file=>{
   assert.deepEqual(await page.evaluate(()=>[...document.querySelectorAll('main h1,main p,main button,main a,main label,main [role=alert]')].filter(node=>{const box=node.getBoundingClientRect();return box.width&&(box.left<0||box.right>innerWidth+.5||node.scrollWidth>node.clientWidth+1&&getComputedStyle(node).display!=='inline');}).map(node=>node.textContent)),[],file+': runs off the page');
   if(SHOTS){await page.evaluate(()=>document.fonts.ready);await page.mouse.move(1,1);await page.waitForTimeout(250);await page.screenshot({path:`${SHOTS}/${name}-${file}-${width}-${locale}.png`});}},
  at:async(path='/sign-in')=>{await page.goto(APP+path);await page.locator('[data-entry-step],form').first().waitFor();if(!early)await page.waitForFunction(()=>Object.keys(document.querySelector('form')??{}).some(key=>key.startsWith('__react')));},
  toPassword:async email=>{await by.email().fill(email);await by.press(t.go);await by.heading(t.welcome);}};
 try{await run({page,context,t,by});if(!early)assert.deepEqual(errors.filter(e=>!/hydrat|Failed to fetch|NetworkError|Load failed/i.test(e)),[]);console.log('ok   ',title);}
 catch(error){fails.push(title);console.log('FAIL ',title,'|',String(error.message).split('\n').slice(0,3).join(' '),'|',page.url());if(SHOTS)await page.screenshot({path:`${SHOTS}/${name}-FAIL-${fails.length}.png`}).catch(()=>{});}
 await context.close();
}
for(const locale of ['en','ja'])for(const [width,height] of [[390,844],[1280,800]])await part(`every state ${locale} ${width}`,{locale,width,height},async({page,t,by})=>{
 await by.at();await by.heading(t.title);await by.shot('01-entry');
 await by.email().fill('mika@');await by.press(t.go);await by.bar(t.notEmail);assert.equal(await by.email().getAttribute('aria-invalid'),'true');assert.equal(await by.email().inputValue(),'mika@');await by.shot('02-not-an-email');
 await by.toPassword('mika@example.com');await by.shot('03-password');
 await by.password().fill('wrong-password');await by.press(t.signIn);await by.bar(t.mismatch);assert.equal(await by.password().inputValue(),'wrong-password');await by.shot('04-wrong-details');
 await set('limit=1');await by.press(t.signIn);await by.bar(t.many);await by.shot('05-too-many');
 await set('down=1');await by.press(t.signIn);await by.bar(t.down);await by.shot('06-not-reached');
 await set('');await by.press(t.again);await by.bar(t.mismatch);
 await by.press(t.toCreate);await by.heading(t.newTitle);assert.equal(await by.email().inputValue(),'mika@example.com');await page.getByText(t.rule,{exact:true}).waitFor();await by.shot('07-create');
 await by.password().fill('short');await by.press(t.create);await by.bar(t.short);assert.equal(await page.getByText(t.rule,{exact:true}).count(),0);await by.shot('08-short-password');
 await by.password().fill('long-enough-1');await by.press(t.create);await by.bar(t.taken);assert.equal(await by.email().inputValue(),'mika@example.com');await by.shot('09-email-has-account');
 await by.email().fill(`new${++fresh}-${name}-${process.pid}@example.com`);await by.press(t.create);await page.waitForURL(/choose-handle/);await by.heading(t.handle);await page.getByText(t.ready).waitFor();await by.shot('10-handle');
});
for(const locale of ['en','ja'])for(const [width,height] of [[390,844],[1280,800]])await part(`resetting ${locale} ${width}`,{locale,width,height},async({page,by,t})=>{
 const field=async text=>{await page.locator('[id$="-error"]').filter({hasText:text}).waitFor();assert.equal(await page.locator('main [role=alert]').count(),1,'no bar as well');};
 const button=()=>page.locator('main form button[type=submit]').first(),alert=()=>page.locator('main [role=alert]'),go=async path=>{await page.goto(APP+path);await page.locator('main h1').waitFor();};
 await by.at();await by.toPassword('mika@example.com');await page.getByRole('link',{name:t.forgot}).click();await page.waitForURL(/reset-password$/);await page.waitForFunction(()=>document.querySelector('input[name="email"]')?.value==='mika@example.com');
 assert.equal(await page.evaluate(()=>document.activeElement===document.querySelector('input[name="email"]')),false,'filled, so not focused');await by.shot('20-reset');
 await by.email().fill('');await button().click();await field(t.enterEmail);
 await by.email().fill('mika@example');await button().click();await field(t.notEmail);assert.equal(await by.email().inputValue(),'mika@example','what was typed stays');await by.shot('21-reset-not-an-email');
 await set('down=1');await by.email().fill('mika@example.com');await button().click();await page.waitForURL(/error=resetFailure/);await alert().waitFor();await by.shot('22-reset-not-sent');
 await set('');await by.email().fill('mika@example.com');await button().click();await page.waitForURL(/sent=1/);await page.locator('main b',{hasText:'mika@example.com'}).waitFor();assert.doesNotMatch(page.url(),/mika/);await by.shot('23-reset-sent');
 await page.getByRole('link',{name:t.another}).click();await page.waitForFunction(()=>{const field=document.querySelector('input[name="email"]');return field?.value==='mika@example.com'&&document.activeElement===field;});
 await go('/new-password');await alert().waitFor();assert.equal(await page.locator('main form').count(),0);assert.equal(Math.round((await page.locator('main a[href="/reset-password"]').boundingBox()).height),48);await by.shot('24-new-password-old-link');
 await by.at();await by.toPassword('mika@example.com');await by.password().fill('from-a-reset-link');await by.password().press('Enter');await page.waitForURL(url=>!url.pathname.startsWith('/sign-in'));await page.waitForLoadState('networkidle');
 await go('/new-password');await by.password().waitFor();assert.equal(await alert().count(),0);await by.shot('25-new-password');
 await page.getByText(t.rule,{exact:true}).waitFor();await by.password().fill('short');await button().click();await field(t.short);assert.equal(await page.getByText(t.rule,{exact:true}).count(),0);await by.shot('26-new-password-short');
 await go('/new-password?error=passwordFailure');await alert().waitFor();await by.shot('27-new-password-not-saved');
 await go('/new-password');await by.password().fill('a-new-password-1');await button().click();await page.waitForURL(url=>url.pathname==='/');await page.getByRole('status').filter({hasText:t.changed}).waitFor();
 const tip=page.locator('[data-pill] [role=tooltip]');assert.equal(await tip.count(),1,'the first-run tip is due');assert.equal(await tip.isVisible(),false,'one at a time');await by.shot('28-password-changed');
 await page.getByRole('status').filter({hasText:t.changed}).waitFor({state:'detached'});if(width<1024)await tip.waitFor();
});
for(const locale of ['en','ja'])for(const [width,height] of [[390,844],[1280,800]])await part(`a handle that can't be used ${locale} ${width}`,{locale,width,height},async({page,t,by})=>{
 await by.at('/sign-up');await by.email().fill(`h${++fresh}-${name}-${process.pid}@example.com`);await by.press(t.go);await by.heading(t.newTitle);await by.password().fill('long-enough-1');await by.press(t.create);await page.waitForURL(/choose-handle/);await by.heading(t.handle);await page.getByText(t.ready).waitFor();const top=async()=>Math.round((await page.locator('h1:visible').boundingBox()).y),before=await top();
 await page.locator('input[name=handle]').fill('taken');await page.locator('main form button[type=submit]').first().click();await page.locator('main [role=alert]').waitFor();
 // The line stays, so the title does not move by the line's height.
 await page.getByText(t.ready).waitFor();assert.ok(Math.abs(await top()-before)<8,`the title moved from ${before} to ${await top()}`);await by.shot('14-handle-taken');
});
// What the app is, by the height of the window.
for(const locale of ['en','ja'])for(const [width,height,mark,line] of [[390,844,1,1],[390,664,1,1],[390,610,1,1],[390,609,0,1],[390,580,0,1],[390,540,0,1],[390,539,0,0],[375,553,0,1],[1280,800,1,1]].map(([width,height,mark,line])=>[width,locale==='ja'&&[610,609,540,539].includes(height)?height+30:height,mark,locale==='ja'&&height===553?0:line]))await part(`introduction ${locale} ${width}x${height}`,{locale,width,height},async({page,by,t})=>{
 await by.at();await by.heading(t.title);
 const seen=await page.evaluate(()=>{const box=node=>{const b=node.getBoundingClientRect();return{top:b.top,bottom:b.bottom,height:b.height,mid:b.left+b.width/2};},intro=document.querySelector('.mfaAuth-intro'),b=box(intro);return{intro:b,mark:box(intro.querySelector('img')),lines:[...intro.querySelectorAll('p')].map(box),form:box(document.querySelector('main header')),scrolls:document.documentElement.scrollHeight-innerHeight};});
 const size=JSON.stringify(seen);
 assert.equal(seen.mark.height,mark?56:0,size);
 if(!line)assert.equal(seen.intro.height,0,size);
 else{assert.ok(seen.lines.every(p=>p.top>=seen.intro.top-.5&&p.bottom<=seen.intro.bottom+.5&&Math.abs(p.mid-width/2)<1),size);
  const gap=seen.form.top-seen.lines.at(-1).bottom,room=width<1024?24:32;assert.ok(gap>=room-1,'room above the form: '+gap);if(width>=1024)assert.ok(gap<=room+1,'desktop: '+gap);
  assert.ok((mark?seen.mark.top:seen.lines[0].top)>=23,'room at the top: '+size);}
 await by.shot(`01-entry-${height}`);
});
// Someone who joined with the wrong account can leave, and nothing of them stays.
for(const locale of ['en','ja'])for(const [width,height] of [[390,844],[1280,800]])await part(`sign out before a handle ${locale} ${width}`,{locale,width,height},async({page,context,t,by})=>{
 const email=`a.rather.long.address.for.one.line.${++fresh}-${name}-${process.pid}@example.com`;
 await by.at('/sign-up');await by.email().fill(email);await by.press(t.go);await by.heading(t.newTitle);await by.password().fill('long-enough-1');await by.press(t.create);await page.waitForURL(/choose-handle/);await by.heading(t.handle);
 await page.locator('[data-signed-in-email]').filter({hasText:email}).waitFor();assert.ok((await page.locator('main:visible').innerText()).replaceAll('\u200b','').includes(t.as));
 const out=page.getByRole('button',{name:t.out,exact:true}),row=await out.boundingBox(),go=await page.locator('main form button[type=submit]').first().boundingBox(),as=await page.locator('p:has([data-signed-in-email])').boundingBox();
 assert.ok(row.height>=44);assert.ok(Math.abs(as.y-go.y-go.height-16)<1.5,'16 px under the button: '+(as.y-go.y-go.height));assert.ok(Math.abs(row.x+row.width/2-width/2)<1);
 await by.shot('10-handle-sign-out');
 await out.click();await page.waitForURL(url=>url.pathname==='/sign-in');await by.heading(t.title);assert.equal(await by.email().inputValue(),'');
 assert.doesNotMatch(JSON.stringify(await context.cookies()),/rather/);assert.doesNotMatch(await page.evaluate(()=>JSON.stringify(sessionStorage)+JSON.stringify(localStorage)),/rather\.long/);
 await by.toPassword(email);await by.password().fill('long-enough-1');await by.password().press('Enter');await page.waitForURL(/choose-handle/);
});
await part('Reset keeps the email',{},async({page,t,by})=>{
 await by.at();await by.toPassword('mika@example.com');await page.getByRole('link',{name:t.forgot}).click();await page.waitForURL(/reset-password$/);
 await page.waitForFunction(()=>document.querySelector('input[name="email"]')?.value==='mika@example.com');await by.shot('11-reset');
});
await part('sign in, come back, another email, sign out',{},async({page,context,t,by})=>{
 await by.at();await by.toPassword('mika@example.com');await page.getByRole('link',{name:t.forgot}).click();await page.waitForURL(/reset-password$/);
 await by.at();await by.toPassword('mika@example.com');await by.password().fill('correct-horse');
 await by.password().press('Enter');await page.waitForURL(url=>!url.pathname.startsWith('/sign-in'));await page.waitForLoadState('networkidle');
 assert.doesNotMatch(JSON.stringify(await context.cookies()),/mika/,'the next person on this browser must not find the email');await page.waitForFunction(()=>!JSON.stringify(sessionStorage).includes('mika@'));
 await by.at();await by.heading(t.title);assert.equal(await by.email().inputValue(),'');
 await by.at('/sign-up');await by.heading(t.title);await by.email().fill('someone@example.com');await by.press(t.go);await by.heading(t.newTitle);
});
await part('the same steps with and without an account',{},async({page,t,by})=>{
 const seen=[];
 for(const email of ['mika@example.com','nobody@example.com']){await by.at();await by.toPassword(email);await by.password().fill('wrong-password');await by.press(t.signIn);await by.bar(t.mismatch);
  seen.push({url:page.url(),text:(await page.locator('main:visible').innerText()).replace(email,'')});}
 assert.deepEqual(seen[0],seen[1]);
});
await part('keeps the way back',{},async({page,by})=>{
 await by.at('/sign-in?returnTo=%2Fhow-it-works%23trust');await by.toPassword('mika@example.com');await by.password().fill('correct-horse');await by.password().press('Enter');await page.waitForURL(/how-it-works\?notice=1/);
});
await part('back is Change, and the typed email stays',{},async({page,t,by})=>{
 await by.at();await by.toPassword('mika@example.com');await by.press(t.back);await by.heading(t.title);assert.equal(await by.email().inputValue(),'mika@example.com');assert.equal(await page.evaluate(()=>document.activeElement?.getAttribute('name')),'email');
});
for(const [what,path] of [['Sign in','/sign-in'],['Create','/sign-up']])await part(`${what} works before the scripts load`,{early:true},async({page,t,by})=>{
 const create=path==='/sign-up',email=create?`early-${name}-${process.pid}@example.com`:'mika@example.com';
 await by.at(path);await by.email().fill('mika@');await by.press(t.go);await by.bar(t.notEmail);assert.equal(await by.email().inputValue(),'mika@');
 await by.email().fill(email);await by.press(t.go);await by.heading(create?t.newTitle:t.welcome);
 await by.password().fill('short');await by.press(create?t.create:t.signIn);await by.bar(create?t.short:t.mismatch);
 if(create)assert.equal(await by.email().inputValue(),email);else await page.getByText(email).waitFor();
 assert.doesNotMatch(page.url(),/@|%40|short/);assert.doesNotMatch(await page.content(),/value="short"/);
 await by.password().fill(create?'long-enough-1':'correct-horse');await by.press(create?t.create:t.signIn);await page.waitForURL(url=>url.pathname===(create?'/choose-handle':'/'));
});
await part('the field and its button stay above a keyboard',{width:375,height:667},async({page,t,by})=>{
 await by.at();await by.toPassword('mika@example.com');await by.password().focus();
 await page.evaluate(()=>{Object.defineProperty(visualViewport,'height',{get:()=>innerHeight-260,configurable:true});visualViewport.dispatchEvent(new Event('resize'));});
 for(const node of [by.password(),page.getByRole('button',{name:t.signIn,exact:true})]){const box=await node.boundingBox();assert.ok(box.y>=0&&box.y+box.height<=667-260,JSON.stringify(box));}
 await by.shot('13-keyboard');
});
await browser.close();console.log(fails.length?`${name}: ${fails.length} FAILED`:`${name}: ok`);process.exit(fails.length?1:0);
