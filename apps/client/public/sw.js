/* Modern Mahjong offline service worker.
 *
 * Strategy:
 *   - Immutable hashed bundles & static assets (/_expo/static/, /assets/, /icons/):
 *     cache-first, populated on first fetch.
 *   - HTML navigations (/, /learn, /tiles, /replays, /match?solo=1):
 *     network-first with cache fallback to exact path or "/" so offline solo
 *     play and tutorials continue to load cleanly.
 *   - Dynamic API & WebSocket paths (/parties/, /lobbies, /quick-match, /stats, /ws):
 *     bypassed completely (never cached).
 */

const STATIC_CACHE = 'mj-static-v3';
const PAGE_CACHE = 'mj-pages-v3';
const KNOWN_CACHES = [STATIC_CACHE, PAGE_CACHE];
const PRECACHE_URLS = ['/', '/learn', '/tiles', '/puzzle', '/calculator', '/manifest.webmanifest'];

function isBypassPath(pathname) {
  return (
    pathname.startsWith('/parties/') ||
    pathname.startsWith('/lobbies') ||
    pathname.startsWith('/quick-match') ||
    pathname.startsWith('/stats') ||
    pathname === '/health' ||
    pathname === '/ws' ||
    pathname.startsWith('/ws/')
  );
}

/**
 * Only cache full `200 OK` same-origin responses; `206 Partial Content`
 * responses have `res.ok === true` but throw `TypeError` in `cache.put()`.
 */
function isCacheableResponse(res) {
  return res.status === 200 && res.type === 'basic';
}

function isImmutableAsset(pathname) {
  return (
    pathname.startsWith('/_expo/static/') ||
    pathname.startsWith('/assets/') ||
    pathname.startsWith('/icons/')
  );
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(PAGE_CACHE)
      .then((cache) =>
        Promise.allSettled(
          PRECACHE_URLS.map((url) =>
            fetch(url, { cache: 'no-cache' }).then((res) => {
              if (isCacheableResponse(res)) {
                return cache.put(url, res);
              }
              return undefined;
            }),
          ),
        ),
      )
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith('mj-') && !KNOWN_CACHES.includes(k))
            .map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  let url;
  try {
    url = new URL(req.url);
  } catch {
    return;
  }
  if (url.origin !== self.location.origin) return;
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
  if (isBypassPath(url.pathname)) return;
  // Never cache same-origin JSON API requests (e.g. cloud `/replays` fetches).
  if (req.mode !== 'navigate') {
    const accept = req.headers.get('accept') || '';
    if (accept.includes('application/json')) return;
  }

  if (isImmutableAsset(url.pathname)) {
    event.respondWith(
      caches.open(STATIC_CACHE).then((cache) =>
        cache.match(req).then((hit) => {
          if (hit) return hit;
          return fetch(req).then((res) => {
            if (isCacheableResponse(res)) {
              cache.put(req, res.clone());
            }
            return res;
          });
        }),
      ),
    );
    return;
  }

  if (req.mode === 'navigate') {
    event.respondWith(
      caches.open(PAGE_CACHE).then((cache) =>
        fetch(req)
          .then((res) => {
            if (isCacheableResponse(res)) {
              cache.put(url.pathname, res.clone());
            }
            return res;
          })
          .catch(() =>
            cache.match(url.pathname).then((hit) => hit || cache.match('/') || Response.error()),
          ),
      ),
    );
    return;
  }

  event.respondWith(
    caches.open(PAGE_CACHE).then((cache) =>
      fetch(req)
        .then((res) => {
          if (isCacheableResponse(res)) {
            cache.put(req, res.clone());
          }
          return res;
        })
        .catch(() => cache.match(req).then((hit) => hit || Response.error())),
    ),
  );
});
