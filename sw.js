/* Bedwright service worker: lets the app open with no signal after one visit.
   Network first, so an online visit always gets the newest version; the cache is only a fallback. */
'use strict';
const CACHE = 'bedwright-v17';
const CORE = [
  '/',
  '/index.html',
  '/stl-slicer-ui.js',
  '/one-tap.js',
  '/js/bw-ready-library.js',
  '/js/bw-build-library.js',
  '/stl-slicer-worker.js',
  '/js/bw-profiles.js',
  '/js/bw-export.js',
  '/js/bw-testgrid.js',
  '/js/bw-3mf.js',
  '/js/bw-trace.js',
  '/js/bw-mesh.js',
  '/js/bw-qr.js',
  '/js/bw-generators.js',
  '/js/bw-generators-ui.js',
  '/js/bw-maps.js',
  '/js/bw-maps-ui.js',
  '/data/sky.json',
  '/data/us-states.json',
  '/js/bw-designs.js',
  '/js/bw-photo3d.js',
  '/js/bw-photo3d-ui.js',
  '/js/bw-helper.js',
  '/js/bw-photo-print.js',
  '/js/bw-easy.js',
  '/css/bw-app.css',
  '/css/bw-photo3d.css',
  '/js/bw-shell.js',
  '/fonts/SpaceGrotesk-Variable.woff2',
  '/js/bw-app.js',
  '/profiles/lasers.json',
  '/profiles/printers.json',
  '/profiles/materials.json',
  '/vendor/clipper.js',
  '/vendor/opentype.min.js',
  '/fonts/DejaVuSans-Bold.ttf',
  '/manifest.webmanifest',
  '/favicon.png',
  '/img/icon-192.png',
  '/img/icon-512.png',
  '/img/icon-maskable-512.png'
];

// Also store every design picture the page uses, so the first offline visit has its thumbnails.
// The list is read from index.html, so new pictures are picked up without editing this file.
function pagePictures() {
  return fetch('/index.html', { cache: 'no-cache' })
    .then((r) => (r.ok ? r.text() : ''))
    .then((html) => Array.from(new Set(html.match(/img\/[A-Za-z0-9._-]+\.(?:png|jpe?g|webp|svg|gif)/g) || [])).map((u) => '/' + u))
    .catch(() => []);
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    Promise.all([caches.open(CACHE), pagePictures()])
      .then(([c, pics]) => Promise.all(CORE.concat(pics.filter((u) => !CORE.includes(u))).map((u) => c.add(u).catch(() => null))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('bedwright-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.ok && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
        }
        return res;
      })
      .catch(() =>
        caches.match(req, { ignoreSearch: req.mode === 'navigate' })
          .then((hit) => hit || (req.mode === 'navigate' ? caches.match('/') : undefined))
          .then((hit) => hit || new Response('Offline', { status: 503, headers: { 'Content-Type': 'text/plain' } }))
      )
  );
});
