const CACHE_NAME = 'arev-pwa-v78';
const APP_SHELL = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './exporter.js',
  './armenian.js',
  './staticEngine.js',
  './spellingEngine.js',
  './spellingLab.js',
  './games.js',
  './boggleLab.js',
  './crosswordLab.js',
  './advCrosswordLab.js',
  './gameLabs.js',
  './corpusLab.js',
  './translator.js',
  './adminLexicon.js',
  './flashcards.js',
  './manifest.webmanifest',
  './icon.svg',
  './icon-192.png',
  './icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL))
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;

  // Heavy lexicon data bundles: Cache-first (instant offline), except lexicon-overrides.json which should stay fresh
  if (url.pathname.includes('/data/') && !url.pathname.endsWith('lexicon-overrides.json')) {
    event.respondWith(
      caches.match(req).then((cached) => {
        if (cached) return cached;
        return fetch(req).then((res) => {
          if (res.ok) {
            const clone = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, clone));
          }
          return res;
        });
      })
    );
    return;
  }

  // App shell: Network-first when online (always checks for updates), cache fallback when offline
  event.respondWith(
    fetch(req, { cache: 'no-cache' })
      .then((res) => {
        if (res.ok) {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, clone));
        }
        return res;
      })
      .catch(() => caches.match(req))
  );
});
