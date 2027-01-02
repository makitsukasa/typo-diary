const assert=require('node:assert/strict');
const fs=require('node:fs'), path=require('node:path'), os=require('node:os'), http=require('node:http'), cp=require('node:child_process');
const root=path.resolve(__dirname,'..');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const wait=async(fn,ms=15000)=>{let end=Date.now()+ms;while(Date.now()<end){let v=await fn();if(v)return v;await sleep(100);}throw Error('wait timeout');};
const MIME={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.svg':'image/svg+xml','.webmanifest':'application/manifest+json'};
const server=http.createServer((req,res)=>{const u=new URL(req.url,'http://localhost');let file=u.pathname==='/'?'index.html':u.pathname.slice(1);if(!['index.html','sw.js','icon.svg','manifest.webmanifest'].includes(file)){res.writeHead(404);return res.end();}res.setHeader('Content-Type',MIME[path.extname(file)]);res.end(fs.readFileSync(path.join(root,file)));});
const browserPath=process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH||process.env.CDP_BROWSER_PATH;
const key='typo-diary/v1';
const word=(text,opts={})=>({text,font:0,size:40,x:.5,y:.5,rot:0,vertical:false,bold:false,...opts});
const entry=(id,ts,theme,items,stamp=true)=>({id,ts,theme,items,stamp});
const fixture=[entry('january2',new Date(2027,0,2,9).getTime(),3,[word('雨の日\n静かな朝',{x:.32,y:.27,rot:-18,bold:true}),word('縦書き・春ABC',{x:.75,y:.55,vertical:true,rot:12,font:2})]),entry('january1',new Date(2027,0,1,9).getTime(),2,[word('帰る')],false),entry('december',new Date(2026,11,31,9).getTime(),0,[word('去年')])];
(async()=>{
  assert.ok(browserPath,'set CDP_BROWSER_PATH');
  const profile=fs.mkdtempSync(path.join(root,'browser-png-')), downloads=path.join(profile,'downloads');
  fs.mkdirSync(downloads);
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const url='http://127.0.0.1:'+server.address().port+'/';
  const browser=cp.spawn(browserPath,['--headless=new','--no-first-run','--no-default-browser-check','--disable-background-networking','--disable-component-update','--disable-sync','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{windowsHide:true,stdio:'ignore'});
  let ws, seq=0, pending=new Map(), target;
  try{
    const active=await wait(()=>{try{return fs.readFileSync(path.join(profile,'DevToolsActivePort'),'utf8').trim().split(/\r?\n/);}catch{return false;}});
    ws=new WebSocket('ws://127.0.0.1:'+active[0]+active[1]);
    await new Promise((r,j)=>{ws.addEventListener('open',r,{once:true});ws.addEventListener('error',j,{once:true});});
    ws.addEventListener('message',ev=>{const msg=JSON.parse(ev.data);if(msg.id&&pending.has(msg.id)){const [r,j]=pending.get(msg.id);pending.delete(msg.id);msg.error?j(Error(JSON.stringify(msg.error))):r(msg.result);}});
    const call=(method,params={},sessionId)=>new Promise((r,j)=>{const id=++seq;pending.set(id,[r,j]);ws.send(JSON.stringify({id,method,params,...(sessionId?{sessionId}:{})}));});
    target=(await call('Target.createTarget',{url:'about:blank'})).targetId;
    const sid=(await call('Target.attachToTarget',{targetId:target,flatten:true})).sessionId;
    const send=(m,p)=>call(m,p,sid);
    const evaluate=async(expression)=>{const r=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(JSON.stringify(r.exceptionDetails));return r.result.value;};
    await send('Page.enable');await send('Network.enable');
    if(!process.env.CDP_TEST_WEBFONTS) await send('Network.setBlockedURLs',{urls:['https://fonts.googleapis.com/*','https://fonts.gstatic.com/*']});
    await call('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:downloads,eventsEnabled:true});
    await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
    await send('Page.addScriptToEvaluateOnNewDocument',{source:'if(location.protocol==="http:"&&!sessionStorage.seeded){localStorage.setItem('+JSON.stringify(key)+','+JSON.stringify(JSON.stringify(fixture))+');sessionStorage.seeded="yes";}'});
    await send('Page.navigate',{url});
    await wait(()=>evaluate('document.querySelectorAll(".cell").length===3'));
    await wait(()=>evaluate('fontLinks.has("Zen Old Mincho")&&fontLinks.has("Stick")'));
    const initialFonts=await evaluate('Array.from(fontLinks.keys()).sort()');
    assert.deepEqual(initialFonts,['Stick','Zen Kaku Gothic New','Zen Old Mincho']);
    console.log('PASS only UI + used visible card family styles initially',initialFonts);
    await evaluate('document.querySelector(".cell").click()');
    await wait(()=>evaluate('document.querySelector("#view-viewer").classList.contains("is-active")'));
    const layout=await evaluate('Array.from(document.querySelectorAll(".viewer-bar button")).map(b=>{let q=b.getBoundingClientRect();return [q.left,q.right,q.top,q.bottom]})');
    assert.ok(layout.every(([l,r,t,b])=>l>=0&&r<=390&&t>=0&&b<=844),JSON.stringify(layout));
    const oldRaw=await evaluate('localStorage.getItem('+JSON.stringify(key)+')');
    const getPNG=async(id,file)=>{
      await evaluate('document.querySelector('+JSON.stringify(id)+').click()');
      const out=await wait(()=>{const p=path.join(downloads,file);if(fs.existsSync(p)&&fs.statSync(p).size>30)return p;return false;},30000);
      const b=fs.readFileSync(out);assert.equal(b.subarray(0,8).toString('hex'),'89504e470d0a1a0a');return {data:b.toString('base64'),width:b.readUInt32BE(16),height:b.readUInt32BE(20),file:out};
    };
    if(process.env.CDP_TEST_WEBFONTS){
      const fonts=await evaluate('(async()=>{await document.fonts.ready;return {count:Array.from(document.fonts).filter(f=>f.status==="loaded").length,css:(await embeddedFontCSS(entries.slice(0,2))).length};})()');
      console.log('WEBFONT',JSON.stringify(fonts));
      if(fonts.count)assert.ok(fonts.css>100,'loaded web fonts must be embedded');
    }
    const one=await getPNG('#btn-png','typo-diary-2027-01-02.png');assert.equal(one.width,1080);assert.equal(one.height,1440);
    const month=await getPNG('#btn-month-png','typo-diary-2027-01.png');assert.equal(month.width,720);assert.equal(month.height,480);
    const stats=await evaluate('(async()=>{let out=[];for(const [data,w,h] of '+JSON.stringify([[one.data,360,480],[month.data,720,480]])+'){let img=new Image();img.src="data:image/png;base64,"+data;await img.decode();let c=document.createElement("canvas");c.width=w;c.height=h;let ctx=c.getContext("2d");ctx.drawImage(img,0,0,w,h);let sample=(x,y)=>Array.from(ctx.getImageData(x,y,1,1).data);let counts={};for(let i=0,px=ctx.getImageData(0,0,360,480).data;i<px.length;i+=4){if(px[i]>80&&px[i+1]>80&&px[i+2]>80)counts.light=(counts.light||0)+1;}out.push({top:sample(0,0),other:sample(w-1,0),counts});}return out;})()');
    assert.deepEqual(stats[0].top,[15,28,46,255]);assert.ok(stats[0].counts.light>100,'PNG must contain actual light glyphs');
    assert.deepEqual(stats[1].top,[15,28,46,255]);assert.deepEqual(stats[1].other,[233,227,216,255]);assert.ok(stats[1].counts.light>100);
    assert.equal(await evaluate('localStorage.getItem('+JSON.stringify(key)+')'),oldRaw);
    // Compare gallery PNG first card against the identical DOM card rendering
    // at 360x480, including text positions, line breaks, mixed vertical glyphs.
    await evaluate('(()=>{let c=newCard(entries[0]);c.id="comparison-card";c.style.position="fixed";c.style.left="0";c.style.top="0";c.style.zIndex="99999";document.body.appendChild(c);})()');
    const shot=(await send('Page.captureScreenshot',{format:'png',clip:{x:0,y:0,width:360,height:480,scale:1},captureBeyondViewport:true})).data;
    await evaluate('document.querySelector("#comparison-card").remove()');
    const resemblance=await evaluate('(async()=>{let masks=[];for(const data of '+JSON.stringify([shot,month.data])+'){let img=new Image();img.src="data:image/png;base64,"+data;await img.decode();let c=document.createElement("canvas");c.width=360;c.height=480;let ctx=c.getContext("2d");ctx.drawImage(img,0,0);let a=ctx.getImageData(0,0,360,480).data,m=[];for(let i=0;i<a.length;i+=4)m.push(a[i]>90&&a[i+1]>90&&a[i+2]>90);masks.push(m);}let union=0,both=0;for(let i=0;i<masks[0].length;i++){if(masks[0][i]||masks[1][i])union++;if(masks[0][i]&&masks[1][i])both++;}return {union,both,ratio:both/union};})()');
    console.log('PNG vs DOM glyph overlap',JSON.stringify(resemblance));assert.ok(resemblance.ratio>.80,'card geometry diverged');
    // Actual entry through UI, including an IME-style input and save, then PNG.
    await evaluate('document.querySelector("#btn-back").click();document.querySelector("#btn-new").click();focusText();document.querySelector("#ghost").value="試験";document.querySelector("#ghost").dispatchEvent(new Event("input"));document.querySelector("#t-ink").value="#ff5500";document.querySelector("#t-ink").dispatchEvent(new Event("input"));document.querySelector("#t-add").click();document.querySelector("#ghost").value="二つ目";document.querySelector("#ghost").dispatchEvent(new Event("input"));document.querySelector("#fontstrip .chip:nth-child(12)").click()');
    assert.ok(await evaluate('fontLinks.has("Train One")'));
    assert.deepEqual(await evaluate('cur.items.map(it=>it.color)'),['#ff5500',null]);
    // A native color input value is per word, not a whole-card theme.
    const word0=await evaluate('(()=>{let r=document.querySelector("#stage .tx[data-i=\\\"0\\\"]").getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()');
    await send('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',clickCount:1,x:word0.x,y:word0.y});
    await send('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',clickCount:1,x:word0.x,y:word0.y});
    const selected=await evaluate('sel');assert.equal(selected,0);
    assert.equal(await evaluate('document.querySelector("#t-ink").value'),'#ff5500');
    await evaluate('document.querySelector("#t-ink-reset").click()');assert.equal(await evaluate('cur.items[0].color'),null);
    await evaluate('document.querySelector("#t-ink").value="#ff5500";document.querySelector("#t-ink").dispatchEvent(new Event("input"));document.querySelector("#palette .swatch:nth-child(2)").click();document.querySelector("#btn-save").click()');
    console.log('PASS add another word, select font lazily, word-specific ink reset and preserved on theme changes');
    await wait(()=>evaluate('document.querySelectorAll(".cell").length===4'));
    const saved=await evaluate('JSON.parse(localStorage.getItem('+JSON.stringify(key)+')).find(e=>e.items.some(it=>it.text==="試験"))');assert.deepEqual(saved.items.map(it=>it.color),['#ff5500',null]);assert.equal(saved.theme,1);
    const colorPixels=await evaluate('(async()=>{let b=await rasterizeCards(entries.filter(e=>e.items.some(it=>it.text==="試験")),false);let img=await createImageBitmap(b);let c=document.createElement("canvas");c.width=360;c.height=480;let ctx=c.getContext("2d");ctx.drawImage(img,0,0,360,480);let a=ctx.getImageData(0,0,360,480).data,n=0;for(let i=0;i<a.length;i+=4)if(a[i]>225&&a[i+1]>60&&a[i+1]<110&&a[i+2]<35)n++;return n;})()');assert.ok(colorPixels>100,'custom ink must reach PNG');
    const priorColorRaw=await evaluate('localStorage.getItem('+JSON.stringify(key)+')');
    await evaluate('(()=>{let bad=JSON.parse(localStorage.getItem("typo-diary/v1"));bad[0].items[0].color="red; background: url(x)";let dt=new DataTransfer();dt.items.add(new File([JSON.stringify(bad)],"bad.json",{type:"application/json"}));let input=document.querySelector("#backup-file");input.files=dt.files;input.dispatchEvent(new Event("change"));})()');
    await wait(()=>evaluate('document.querySelector("#toast").textContent.includes("形式が正しくありません")'));assert.equal(await evaluate('localStorage.getItem('+JSON.stringify(key)+')'),priorColorRaw);
    console.log('PASS saved optional color, exported real custom-ink pixels, invalid color import rejected without overwriting');
    await evaluate('document.querySelector(".cell").click()');
    await wait(()=>evaluate('document.querySelector("#view-viewer").classList.contains("is-active")'));
    const stamp=await evaluate('stampOf(entries[0].ts).replace(/\\./g,"-")');
    // Failed render must retain diary and re-enable controls.
    await evaluate('window.originalRasterize=rasterizeCards;rasterizeCards=async()=>{throw Error("fixture")};document.querySelector("#btn-png").click()');
    await wait(()=>evaluate('document.querySelector("#toast").textContent.includes("画像を書き出せませんでした")&&!document.querySelector("#btn-png").disabled'));
    assert.ok(await evaluate('JSON.parse(localStorage.getItem('+JSON.stringify(key)+')).some(e=>e.items[0].text==="試験")'));
    // The worker must make the app shell usable without a network.
    await evaluate('navigator.serviceWorker.ready.then(()=>true)');
    await wait(()=>evaluate('!!navigator.serviceWorker.controller'));
    await send('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});
    await send('Page.reload');
    await wait(()=>evaluate('document.querySelectorAll(".cell").length===4'));
    const offlineBlob=await evaluate('rasterizeCards(entries.slice(0,1),false).then(b=>({size:b.size,type:b.type}))');
    assert.equal(offlineBlob.type,'image/png');assert.ok(offlineBlob.size>1000);
    console.log('PASS offline shell, saved diary and PNG rendering');
    // A long archive must not cause a font used only at its bottom to load.
    await send('Network.emulateNetworkConditions',{offline:false,latency:0,downloadThroughput:-1,uploadThroughput:-1});
    const archive=Array.from({length:40},(_,i)=>entry('archive'+i,new Date(2026,11,31-i,9).getTime(),0,[word('記録'+i,{font:i===39?11:0})],false));
    // The one-word v0 schema remains readable with no custom color.
    archive[0]={id:'legacy',ts:new Date(2027,0,1,9).getTime(),theme:0,stamp:false,text:'旧形式',font:0,size:34,x:.5,y:.5,rot:0,vertical:false,bold:false};
    await evaluate('localStorage.setItem('+JSON.stringify(key)+','+JSON.stringify(JSON.stringify(archive))+')');
    await send('Page.reload');await wait(()=>evaluate('document.querySelectorAll(".cell").length===40'));
    await wait(()=>evaluate('fontLinks.has("Zen Old Mincho")'));assert.equal(await evaluate('fontLinks.has("Train One")'),false);
    const geometry=await evaluate('(()=>{let g=document.querySelector("#grid"),rects=Array.from(g.querySelectorAll(".cell")).map(c=>c.getBoundingClientRect()),overlap=0;for(let i=0;i<rects.length;i++)for(let j=i+1;j<rects.length;j++){let a=rects[i],b=rects[j];if(Math.min(a.right,b.right)-Math.max(a.left,b.left)>1&&Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>1)overlap++;}return {height:g.scrollHeight,view:g.clientHeight,overlap};})()');assert.ok(geometry.height>geometry.view*2);assert.equal(geometry.overlap,0);console.log('PASS archive cards do not overlap',JSON.stringify(geometry));
    assert.deepEqual(await evaluate('entries[0].items.map(it=>[it.text,it.color])'),[['旧形式',null]]);
    await evaluate('document.querySelector("#grid").scrollTop=document.querySelector("#grid").scrollHeight');await wait(()=>evaluate('fontLinks.has("Train One")'));
    console.log('PASS real offscreen archive does not load unused font until scrolled; legacy one-word card imports with inherited ink');
    console.log('PASS mobile viewer layout, real PNG 1080x1440 with glyphs, month 720x480 with only selected month, localStorage intact, real entry save, export failure restores control');
    console.log('Files:',one.file,month.file,JSON.stringify(stats));
    await call('Browser.close').catch(()=>{});
  }finally{if(ws)ws.close();if(browser.exitCode===null)browser.kill();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});