// Stale-while-revalidate service worker: the app opens instantly and offline,
// and picks up new versions on the next launch. Bump CACHE when you want a hard reset.
const CACHE = 'stillwater-v5';
const ASSETS = [
  './', 'index.html', 'style.css', 'motion.css', 'app.js', 'motion.js', 'sounds.js', 'scripts.js',
  'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png'
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  // Recorded tracks: leave to the network. Safari streams audio with Range requests, and a
  // cached full response breaks playback and seeking on iOS.
  if (new URL(e.request.url).pathname.includes('/audio/')) return;
  e.respondWith(
    caches.open(CACHE).then(async cache => {
      const hit = await cache.match(e.request, { ignoreSearch: true });
      const net = fetch(e.request)
        .then(res => { if (res && res.ok) cache.put(e.request, res.clone()); return res; })
        .catch(() => hit);
      return hit || net;
    })
  );
});
