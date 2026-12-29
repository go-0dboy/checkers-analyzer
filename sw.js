/**
 * sw.js — service worker: «сначала сеть, офлайн — из кеша» (network-first).
 * Обновления кода применяются при обычной перезагрузке; bump CACHE чистит старое.
 * Только ресурсы версии нового движка.
 */
const CACHE = 'checkers-v27-research-r26';
const ASSETS = [
  './', './index.html', './style.css', './manifest.webmanifest',
  './icons/icon.svg', './icons/icon-maskable.svg',
  './js/bootstrap.js', './js/main.js', './js/rules.js', './js/board.js', './js/history.js', './js/pdn.js',
  './js/storage.js', './js/themes.js', './js/toast.js', './js/export.js', './js/settings.js',
  './js/library.js', './js/openings.js', './js/gamesdb.js', './js/idb.js',
  './js/ai.js', './js/models/rdg-eval.js', './js/verified-tablebase.js', './js/vendor/rd-engine.js', './data/rd-tb-123.gz', './data/rd-tb-4.gz', './js/ai-worker.js', './js/analysis-options.js', './js/analysis-cache.js', './js/move-quality.js', './js/review-facts.js', './js/game-review.js', './js/research-rules.js', './js/research-notation.js', './js/research-proof.js', './js/research-session.js', './js/research-knowledge.js', './js/research-ui.js', './js/research-worker.js', './js/research-host.js', './research-service.html', './js/master-index.js', './js/master-ui.js', './js/master-import-worker.js',
  './data/games.json', './data/openings.json', './data/manifest.json',
];
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then(async (cache) => {
      const results = await Promise.allSettled(ASSETS.map((url) => cache.add(url)));
      const failed = results.filter((r) => r.status === 'rejected');
      if (failed.length) console.warn('SW: некоторые файлы не закэшированы:', failed.length);
      return self.skipWaiting();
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