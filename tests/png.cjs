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
    await evaluate('document.querySelector("#btn-back").click();document.querySelector("#btn-new").click();focusText();document.querySelector("#ghost").value="試験";document.querySelector("#ghost").dispatchEvent(new Event("input"));document.querySelector("#btn-save").click()');
    await wait(()=>evaluate('document.querySelectorAll(".cell").length===4'));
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
    console.log('PASS mobile viewer layout, real PNG 1080x1440 with glyphs, month 720x480 with only selected month, localStorage intact, real entry save, export failure restores control');
    console.log('Files:',one.file,month.file,JSON.stringify(stats));
    await call('Browser.close').catch(()=>{});
  }finally{if(ws)ws.close();if(browser.exitCode===null)browser.kill();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});