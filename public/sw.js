// =====================================================================
// RedijaApp — Service Worker PWA (RDJ-04.1, RDJ-04.2, RDJ-04.3)
// =====================================================================
// Estratégias de cache:
// - App Shell (index.html, bundles JS/CSS principais, manifest, offline.html): Precache
// - Typst .wasm e fontes (/fonts/): Cache-First (grandes e versionados)
// - Documentação (/docs): Network-First (sem precache para não atrasar 1º acesso)
// - Atualização controlada: nunca chama skipWaiting() sozinho; aguarda mensagem SKIP_WAITING

const CACHE_VERSION = '__REDIJA_PWA_VERSION__';
const APP_SHELL_CACHE = `redija-shell-${CACHE_VERSION}`;
const HEAVY_ASSETS_CACHE = 'redija-heavy-assets-v1';
const DOCS_CACHE = 'redija-docs-v1';
const OFFLINE_FALLBACK_URL = '/offline.html';

const PRECACHE_URLS = __REDIJA_PRECACHE_URLS__;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(APP_SHELL_CACHE).then((cache) => {
      const urls = Array.isArray(PRECACHE_URLS)
        ? PRECACHE_URLS
        : ['/', '/index.html', '/manifest.webmanifest', '/offline.html', '/favicon.svg', '/theme-init.js'];
      return cache.addAll(urls).catch(() => {
        // Fallback em dev onde alguns assets podem variar
        return cache.addAll(['/', '/offline.html', '/manifest.webmanifest']);
      });
    }),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter(
              (key) =>
                key.startsWith('redija-shell-') && key !== APP_SHELL_CACHE,
            )
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response && response.ok) {
    cache.put(request, response.clone()).catch(() => {});
  }
  return response;
}

async function networkFirst(request, cacheName, fallbackUrl) {
  const cache = await caches.open(cacheName);
  try {
    const response = await fetch(request);
    if (response && response.ok) {
      cache.put(request, response.clone()).catch(() => {});
    }
    return response;
  } catch {
    const cached = await cache.match(request);
    if (cached) return cached;
    if (fallbackUrl) {
      const shellCache = await caches.open(APP_SHELL_CACHE);
      const fallback = await shellCache.match(fallbackUrl);
      if (fallback) return fallback;
    }
    throw new Error('Offline and not cached');
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) {
    return;
  }

  // Nunca interceptar o próprio service worker nem manifest (devem vir frescos do servidor)
  if (url.pathname === '/sw.js' || url.pathname === '/manifest.webmanifest') {
    return;
  }

  // 1. Typst .wasm e fontes (/fonts/): Cache-First (RDJ-04.2)
  if (url.pathname.endsWith('.wasm') || url.pathname.startsWith('/fonts/')) {
    event.respondWith(cacheFirst(request, HEAVY_ASSETS_CACHE));
    return;
  }

  // 2. Documentação (/docs): Network-First (RDJ-04.2)
  if (url.pathname === '/docs' || url.pathname.startsWith('/docs/')) {
    event.respondWith(networkFirst(request, DOCS_CACHE, '/index.html'));
    return;
  }

  // 3. Navegação SPA: Network-First -> fallback app shell -> fallback offline.html (RDJ-04.2 Cenário 5)
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(APP_SHELL_CACHE).then((c) => c.put('/index.html', copy)).catch(() => {});
          }
          return response;
        })
        .catch(async () => {
          const shellCache = await caches.open(APP_SHELL_CACHE);
          const cachedShell =
            (await shellCache.match('/index.html')) || (await shellCache.match('/'));
          if (cachedShell) return cachedShell;
          const offlinePage = await shellCache.match(OFFLINE_FALLBACK_URL);
          if (offlinePage) return offlinePage;
          return new Response('Offline', { status: 503, statusText: 'Offline' });
        }),
    );
    return;
  }

  // 4. Assets estáticos do app shell (/assets/*, /icons/*, etc.): Cache-First com atualização
  if (
    url.pathname.startsWith('/assets/') ||
    url.pathname.startsWith('/icons/') ||
    url.pathname === '/favicon.svg' ||
    url.pathname === '/theme-init.js'
  ) {
    event.respondWith(cacheFirst(request, APP_SHELL_CACHE));
  }
});
