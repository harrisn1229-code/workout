/* Network first for the app's own files (so a new version shows on the next open), falling back to the
   cache when offline or when the network takes over 2.5s. Raise VERSION whenever any file changes. */
const VERSION = 'workout-v10';
const FILES = ['./', 'index.html', 'app.css', 'app.js', 'manifest.webmanifest', 'icon.svg', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'apple-touch-icon.png', 'fonts/big-shoulders-display.woff2'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const r = e.request;
  if (r.method !== 'GET' || new URL(r.url).origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(VERSION);
    const net = fetch(r, { cache: 'no-cache' }).then(res => { if (res.ok) cache.put(r, res.clone()); return res; });
    const hit = await cache.match(r, { ignoreSearch: true });
    if (!hit) return net.catch(() => r.mode === 'navigate' ? cache.match('./') : Response.error());
    return Promise.race([net.catch(() => hit), new Promise(ok => setTimeout(() => ok(hit), 2500))]);
  })());
});
