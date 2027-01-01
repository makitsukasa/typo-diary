// 実機確認用の静的サーバ。依存なし。
//   node serve.js [port]
//
// python -m http.server を使わないのは、ストア版 Python (WindowsApps) の実体パスが
// 更新で変わり、新しいパスに受信ブロックのルールが入っていてLANから届かないため。
// node.exe には受信許可が入っているのでこちらを使う。
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

const root = __dirname;
const port = Number(process.argv[2]) || 8765;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.woff2': 'font/woff2'
};

http.createServer(function(req, res){
  let urlPath;
  try { urlPath = decodeURIComponent(req.url.split('?')[0]); }
  catch { res.writeHead(400); return res.end('bad request'); }
  const asset = urlPath === '/' ? 'index.html' : urlPath.slice(1);
  // LAN に公開するのはアプリの静的資産のみ。.git 等のローカルファイルは出さない。
  if(!['index.html','sw.js','icon.svg','manifest.webmanifest'].includes(asset)){
    res.writeHead(403, {'Content-Type': 'text/plain'});
    return res.end('forbidden');
  }
  const file = path.join(root, asset);
  fs.readFile(file, function(err, buf){
    const from = (req.socket.remoteAddress || '').replace('::ffff:', '');
    console.log(new Date().toTimeString().slice(0,8), from, req.method, urlPath, err ? 404 : 200);
    if(err){
      res.writeHead(404, {'Content-Type': 'text/plain'});
      return res.end('404');
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-cache'
    });
    res.end(buf);
  });
}).listen(port, '0.0.0.0', function(){
  const nets = os.networkInterfaces();
  const addrs = [];
  for(const name of Object.keys(nets)){
    for(const ni of nets[name]){
      if(ni.family === 'IPv4' && !ni.internal) addrs.push(ni.address + '  (' + name + ')');
    }
  }
  console.log('listening on 0.0.0.0:' + port);
  addrs.forEach(function(a){ console.log('  http://' + a.split('  ')[0] + ':' + port + '/   ' + a.split('  ')[1]); });
});
