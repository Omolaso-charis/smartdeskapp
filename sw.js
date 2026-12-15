const CACHE = 'smartdesk-v18';
const SHELL = ['./','./index.html','./manifest.json','./favicon.svg','./icon-180.png','./icon-192.png','./icon-512.png','./icon-maskable-512.png','./favicon-32.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL))); self.skipWaiting(); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
// Network first so updates show; cached copy when offline.
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || /^\/(\.netlify\/|api\/|cal\/)/.test(new URL(e.request.url).pathname)) return;
  e.respondWith(fetch(e.request).then(res => {
    const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)).catch(() => {}); return res;
  }).catch(() => caches.match(e.request).then(r => r || caches.match('./index.html'))));
});
