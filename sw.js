/**
 * sw.js — service worker: «сначала сеть, офлайн — из кеша» (network-first).
 * Обновления кода применяются при обычной перезагрузке; bump CACHE чистит старое.
 * Только ресурсы версии нового движка.
 */
const CACHE = 'checkers-v49-branch-r48';
const ASSETS = [
  './', './index.html', './style.css', './manifest.webmanifest',
  './icons/icon.svg', './icons/icon-maskable.svg',
  './js/bootstrap.js', './js/main.js', './js/rules.js', './js/adjudication.js', './js/road-draw-mask.js', './js/board.js', './js/gesture.js', './js/history.js', './js/pdn.js',
  './js/storage.js', './js/dialogs.js', './js/working-session.js', './js/pdn-stream.js', './js/themes.js', './js/toast.js', './js/export.js', './js/settings.js',
  './js/library.js', './js/archive-ui.js', './js/rdg/archive.js', './js/openings.js', './js/gamesdb.js', './js/idb.js',
  './js/ai.js', './js/models/rdg-eval.js', './js/verified-tablebase.js', './js/vendor/rd-engine.js', './data/rd-tb-123.gz', './data/rd-tb-4.gz', './js/ai-worker.js', './js/bot-game.js', './js/analysis-options.js', './js/analysis-cache.js', './js/move-quality.js', './js/review-facts.js', './js/combination.js', './js/engine-book.js', './data/rd-book.json', './data/rd-book.gz', './js/game-review.js', './js/master-index.js', './js/master-ui.js', './js/rdg-library-worker.js', './js/rdg-library-service.js', './js/rdg/codec.js', './js/rdg/format.js', './js/rdg/database.js', './js/rdg/metadata.js', './js/rdg/pdn-stream.js', './js/rdg/identity.js', './js/rdg/overlay.js', './js/rdg/packaged.js', './js/rdg/personal.js', './js/rdg/fflate.js',
  './data/rdg-library/manifest.json', './data/openings.json', './data/manifest.json',
];
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then(async (cache) => {
      try{await cache.addAll(ASSETS);return self.skipWaiting();}
      catch(e){await caches.delete(CACHE);throw e;}
    })
  );
});
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('checkers-') && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim())
  );
});
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  event.respondWith((async () => {
    try {
      const fresh = await fetch(req, { cache: 'no-store' });
      if (fresh && fresh.ok) {
        const copy = fresh.clone();
        caches.open(CACHE).then((c) => c.put(req, copy));
      }
      return fresh;
    } catch (err) {
      const cached = await caches.match(req);
      if (cached) return cached;
      if (req.mode === 'navigate') {
        const shell = await caches.match('./index.html');
        if (shell) return shell;
      }
      return new Response('Offline', { status: 503, statusText: 'Service Unavailable' });
    }
  })());
});