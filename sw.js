/* MathBoard Pro service worker — offline-first app shell */
const VERSION = 'mbp-v4';
const ASSETS = [
  './',
  './css/app.css',
  './css/fonts.css',
  './fonts/19a7caadfb.woff2',
  './fonts/31050a1b1b.woff2',
  './fonts/3449474373.woff2',
  './fonts/3d5fa3cb30.woff2',
  './fonts/57fa599974.woff2',
  './fonts/5bfa49cac4.woff2',
  './fonts/63b80959f1.woff2',
  './fonts/714d40cf07.woff2',
  './fonts/7a08883fff.woff2',
  './fonts/886e61797a.woff2',
  './fonts/8fcb9d2de6.woff2',
  './fonts/9bed17fb92.woff2',
  './fonts/9f8077e0b3.woff2',
  './fonts/a4a4905b8b.woff2',
  './fonts/a5764c6e27.woff2',
  './fonts/c884086c25.woff2',
  './fonts/c9b2b5ffd2.woff2',
  './fonts/caa2f572bc.woff2',
  './fonts/cceb6a7339.woff2',
  './fonts/db4883d0cf.woff2',
  './fonts/e45d5f4f4a.woff2',
  './fonts/ee18713634.woff2',
  './fonts/f98f89272e.woff2',
  './icon-192.png',
  './icon-512.png',
  './index.html',
  './js/app.js',
  './js/core.js',
  './js/export.js',
  './js/i18n/ar.js',
  './js/math.js',
  './js/model.js',
  './js/render.js',
  './js/tools.js',
  './js/ui.js',
  './manifest.webmanifest',
  './vendor/katex.css',
  './vendor/katex.min.js.gz',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || !req.url.startsWith(self.location.origin)) return;
  e.respondWith(
    caches.match(req).then(hit => {
      if (hit) {
        // refresh in the background
        fetch(req).then(res => { if (res && res.ok) caches.open(VERSION).then(c => c.put(req, res.clone())); }).catch(() => {});
        return hit;
      }
      return fetch(req).then(res => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(VERSION).then(c => c.put(req, copy));
        }
        return res;
      }).catch(() => caches.match('./index.html'));
    })
  );
});
