/* Modern Mahjong offline service worker.
 *
 * Installing downloads one whole build, so the app opens offline after a single
 * visit and no page ever runs on a mix of two deploys:
 *   - A build that can't be fetched whole doesn't install, and the one already
 *     here carries on.
 *   - A new build waits until every tab of the old one is closed, then deletes
 *     the old files and takes over.
 *   - Page loads ask the network first, so a reload gets the newest deploy.
 *     Offline they open the newest build held here.
 */

// `scripts/build-sw.mjs` fills this in from the exported files. As it stands,
// nothing matches it and the worker refuses to install.
const BUILD = { id: 'unbuilt', files: [] };

const BUILD_PREFIX = 'mj-build-';
const CACHE = BUILD_PREFIX + BUILD.id;

/** Files Metro names by content hash: the same path always means the same bytes. */
function isHashedFile(pathname) {
  return pathname.startsWith('/_expo/static/') || pathname.startsWith('/assets/');
}

/** Static PWA manifest and icons precached alongside hashed assets for offline launch. */
function isPwaAsset(pathname) {
  return pathname === '/manifest.webmanifest' || pathname.startsWith('/icons/');
}

function isPrecachedAsset(pathname) {
  return isHashedFile(pathname) || isPwaAsset(pathname);
}

/** Pages answers a path it doesn't know with the app's HTML and a 200. */
function isFile(res) {
  return res.ok && !(res.headers.get('Content-Type') || '').includes('text/html');
}

/** Copy a file into `cache`, reusing another build's copy only for content-hashed paths. */
async function keepFile(cache, pathname) {
  const hashed = isHashedFile(pathname);
  const held = hashed ? await caches.match(pathname) : undefined;
  const res =
    held && isFile(held) ? held : await fetch(pathname, hashed ? undefined : { cache: 'no-cache' });
  // A missing guide can return the SPA with a 200. Do not cache that shell
  // as an article or it will open the unknown-route screen offline.
  const valid = pathname.endsWith('/')
    ? res.ok && (await res.clone().text()).includes('<main id="guide"')
    : isFile(res);
  if (!valid) throw new Error(`${pathname} is not on the server`);
  await cache.put(pathname, res);
}

/** The app shell handles dynamic routes. Each guide edition stands alone. */
async function keepPage(cache) {
  const page = await fetch('/', { cache: 'no-cache' });
  if (!page.ok) throw new Error('page fetch failed');
  const files = (await page.clone().text()).match(/\/_expo\/static\/[^"']+/g) || [];
  if (files.length === 0 || !files.every((file) => BUILD.files.includes(file))) {
    throw new Error('the page belongs to another deploy');
  }
  await cache.put('/', page);
}

async function install() {
  const cache = await caches.open(CACHE);
  try {
    await Promise.all(BUILD.files.map((file) => keepFile(cache, file)));
    // Last, so that a cache with a page in it is always a whole build.
    await keepPage(cache);
  } catch (err) {
    await caches.delete(CACHE);
    throw err;
  }

  // Open tabs run on the oldest build here, or on the latest before this one if they
  // were reloaded since. A tab left open for weeks would collect all those between.
  // Only count complete builds (those holding '/') so a stray partial cache never
  // displaces the live previous build from the retention window.
  const others = (await caches.keys()).filter(
    (key) => key.startsWith(BUILD_PREFIX) && key !== CACHE,
  );
  const complete = [];
  for (const key of others) {
    if (await caches.match('/', { cacheName: key })) complete.push(key);
  }
  await Promise.all(complete.slice(1, -1).map((key) => caches.delete(key)));
}

async function activate() {
  const allKeys = await caches.keys(); // oldest first
  const keys = allKeys.filter((key) => key.startsWith(BUILD_PREFIX));
  const ours = keys.indexOf(CACHE);
  for (const [i, key] of keys.entries()) {
    // After ours comes a newer build still downloading, which has no page yet, or a
    // whole one: a deploy that was rolled back to this build. If storage eviction
    // dropped ours (ours === -1), treat downloading as false so stray partials are cleaned.
    const downloading = ours !== -1 && i > ours && !(await caches.match('/', { cacheName: key }));
    if (i !== ours && !downloading) await caches.delete(key);
  }
  // Clear legacy pre-manifest worker caches without touching unrelated origin caches.
  for (const key of allKeys) {
    if (key.startsWith('mj-static-') || key.startsWith('mj-pages-')) {
      await caches.delete(key);
    }
  }
  await self.clients.claim();
}

async function openPage(request, path = '/') {
  try {
    return await fetch(request);
  } catch (offline) {
    const keys = (await caches.keys()).filter((key) => key.startsWith(BUILD_PREFIX));
    for (const cacheName of keys.reverse()) {
      const shell = await caches.match('/', { cacheName });
      if (!shell) continue;
      if (path === '/') return shell;
      const guide = await caches.match(path, { cacheName });
      if (guide) return guide;
    }
    throw offline;
  }
}

/** Media elements ask for byte ranges, and some refuse to play a whole file sent in reply. */
async function partOf(file, start, end) {
  const bytes = await file.blob();
  const last = Math.min(end, bytes.size - 1);
  if (start > last) {
    return new Response(null, {
      status: 416,
      headers: { 'Content-Range': `bytes */${bytes.size}` },
    });
  }
  return new Response(bytes.slice(start, last + 1), {
    status: 206,
    headers: {
      'Accept-Ranges': 'bytes',
      'Content-Length': String(last - start + 1),
      'Content-Range': `bytes ${start}-${last}/${bytes.size}`,
      'Content-Type': file.headers.get('Content-Type') || '',
    },
  });
}

async function openFile(request) {
  const file = await caches.match(request.url);
  if (!file) return fetch(request);
  const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.get('Range') || '');
  return range
    ? partOf(file, Number(range[1]), range[2] ? Number(range[2]) : Number.POSITIVE_INFINITY)
    : file;
}

self.addEventListener('install', (event) => event.waitUntil(install()));
self.addEventListener('activate', (event) => event.waitUntil(activate()));
self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  const guide = BUILD.guides?.find(
    (path) =>
      path === url.pathname ||
      (path.endsWith('/') &&
        (path.slice(0, -1) === url.pathname || `${path}index.html` === url.pathname)),
  );
  if (guide) event.respondWith(openPage(request, guide));
  else if (request.mode === 'navigate') event.respondWith(openPage(request));
  else if (isPrecachedAsset(url.pathname)) event.respondWith(openFile(request));
});
