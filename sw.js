const CACHE = 'typo-diary-v4';
const ASSETS = ['./', './index.html', './manifest.webmanifest', './icon.svg'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(ks => Promise.all(ks.filter(k => /^typo-diary-v[0-9]+$/.test(k) && k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const sameOrigin = url.origin === location.origin;

  // 自前のファイルはネットワーク優先。開発中の更新がそのまま反映される。
  // オフライン時だけキャッシュに落ちる。
  if (sameOrigin && url.pathname.startsWith(new URL('./', self.registration.scope).pathname)) {
    e.respondWith(
      fetch(req).then(res => {
        const copy = res.clone();
        if (res.ok || res.type === 'opaque') caches.open(CACHE).then(c => c.put(req, copy));
        return res;
      }).catch(() => caches.open(CACHE).then(c => c.match(req).then(hit => hit || (req.mode === 'navigate' ? c.match('./index.html') : Response.error()))))
    );
    return;
  }

  // フォントは重いのでキャッシュ優先
  if (url.hostname === 'fonts.gstatic.com' || url.hostname === 'fonts.googleapis.com') {
    e.respondWith(
      caches.open(CACHE).then(c => c.match(req)).then(hit => (hit && !(req.mode === 'cors' && hit.type === 'opaque')) ? hit : fetch(req).then(res => {
        const copy = res.clone();
        if (res.ok || res.type === 'opaque') caches.open(CACHE).then(c => c.put(req, copy));
        return res;
      }))
    );
  }
});
