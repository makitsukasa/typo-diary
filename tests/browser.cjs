const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const {chromium} = require('playwright');
const root = path.resolve(__dirname,'..');
const MIME={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.svg':'image/svg+xml','.webmanifest':'application/manifest+json'};
const server=http.createServer((req,res)=>{
  const url=new URL(req.url,'http://localhost');
  const file=url.pathname==='/diary/'?'index.html':url.pathname.replace(/^\/diary\//,'');
  if(!['index.html','sw.js','icon.svg','manifest.webmanifest'].includes(file)){res.writeHead(404);return res.end();}
  res.setHeader('Content-Type',MIME[path.extname(file)]);res.end(fs.readFileSync(path.join(root,file)));
});
const KEY='typo-diary/v1', recovery=KEY+'/recovery';
const word=(text)=>({text,font:0,size:34,x:.5,y:.5,rot:0,vertical:false,bold:false});
const entry=(id,text)=>({id,ts:Date.UTC(2026,0,1),theme:0,stamp:true,items:[word(text)]});
async function setFile(p,value){await p.locator('#backup-file').setInputFiles({name:'backup.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(value))});}
async function main(){
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const url='http://127.0.0.1:'+server.address().port+'/diary/';
  const browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,args:['--no-sandbox']});
  async function fresh(raw){
    const c=await browser.newContext({viewport:{width:390,height:844}});
    await c.route('https://**/*',route=>route.abort());
    const p=await c.newPage();
    if(raw!==undefined) await p.addInitScript(({key,raw})=>{ if(sessionStorage.getItem('seeded')===null){localStorage.setItem(key,raw);sessionStorage.setItem('seeded','yes');} },{key:KEY,raw});
    await p.goto(url);
    return {p,c};
  }
  try {
    const a=entry('old','雨'), b=entry('new','海');
    const raw=JSON.stringify([a]);
    let {p,c}=await fresh(raw);
    assert.equal(await p.locator('.cell').count(),1);
    const download= p.waitForEvent('download');await p.locator('#btn-backup').click();const d=await download;
    assert.equal(JSON.parse(fs.readFileSync(await d.path(),'utf8')).entries[0].items[0].text,'雨');
    await setFile(p,{format:'typo-diary-backup',version:1,entries:[a,b]});
    await p.waitForFunction(()=>document.querySelectorAll('.cell').length===2);
    assert.equal(await p.evaluate(key=>JSON.parse(localStorage.getItem(key)).length,KEY),2);
    const merged=await p.evaluate(key=>localStorage.getItem(key),KEY);
    await setFile(p,[entry('old','conflict')]);
    await p.getByText('同じIDで異なる日記があります。何も変更していません').waitFor();
    assert.equal(await p.evaluate(key=>localStorage.getItem(key),KEY),merged);
    await setFile(p,[{...b,theme:999}]);
    await p.getByText('形式が正しくありません。何も変更していません').waitFor();
    assert.equal(await p.evaluate(key=>localStorage.getItem(key),KEY),merged);
    await p.locator('#btn-new').click();
    await p.evaluate(()=>{focusText();document.querySelector('#ghost').value='試験';document.querySelector('#ghost').dispatchEvent(new Event('input'))});
    await p.evaluate(()=>{const save=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){if(k==='typo-diary/v1')throw new Error('fixture quota');return save.call(this,k,v);}});
    await p.locator('#btn-save').click();
    assert.equal(await p.locator('#view-editor').isVisible(),true);
    assert.equal(await p.locator('#stage .tx').first().textContent(),'試験');
    assert.equal(await p.evaluate(key=>localStorage.getItem(key),KEY),merged);
    await p.locator('#btn-cancel').click();
    await p.locator('.cell').first().click();
    await p.locator('#btn-del').click();await p.locator('#btn-del').click();
    assert.equal(await p.locator('#view-viewer').isVisible(),true);
    assert.equal(await p.evaluate(key=>localStorage.getItem(key),KEY),merged);
    console.log('PASS backup, merge, conflicting/invalid import, failed edit/delete retains data and screen');
    await c.close();
    ({p,c}=await fresh('{"damaged":'));
    assert.equal(await p.locator('#btn-new').isDisabled(),true);
    assert.equal(await p.evaluate(key=>localStorage.getItem(key),KEY),'{"damaged":');
    const rawDl=p.waitForEvent('download');await p.locator('#btn-backup').click();assert.equal(fs.readFileSync(await (await rawDl).path(),'utf8'),'{"damaged":');
    p.once('dialog',dialog=>dialog.dismiss());await setFile(p,[b]);await p.waitForTimeout(200);
    assert.equal(await p.evaluate(key=>localStorage.getItem(key),KEY),'{"damaged":');
    p.once('dialog',dialog=>dialog.accept());await setFile(p,[b]);
    await p.waitForFunction(()=>document.querySelectorAll('.cell').length===1);
    assert.equal(await p.evaluate(key=>localStorage.getItem(key),recovery),'{"damaged":');
    assert.equal(await p.evaluate(key=>JSON.parse(localStorage.getItem(key))[0].id,KEY),'new');
    assert.equal(await p.locator('#btn-recovery').isVisible(),true);
    await p.reload();await p.locator('.cell').waitFor();
    assert.equal(await p.locator('#btn-recovery').isVisible(),true);
    console.log('PASS malformed data remains intact, raw download and explicit preserved recovery, reload');
    await c.close();
    // Seed a foreign and old app cache before enabling the new worker.
    ({p,c}=await fresh());
    await p.evaluate(async()=>{await caches.open('other-app-fixture');await caches.open('typo-diary-v2')});
    await p.evaluate(async()=>{const r=await navigator.serviceWorker.ready;await r.unregister();});
    await p.reload();
    await p.evaluate(()=>navigator.serviceWorker.ready);
    await p.waitForFunction(async()=>!(await caches.keys()).includes('typo-diary-v2'));
    assert.ok(await p.evaluate(async()=>(await caches.keys()).includes('other-app-fixture')));
    await c.setOffline(true);await p.reload();assert.equal(await p.locator('h1').textContent(),'日記');
    console.log('PASS isolated service worker cache cleanup and offline page');
    await c.close();
  }finally{await browser.close();await new Promise(r=>server.close(r));}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
