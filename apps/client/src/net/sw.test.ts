// @vitest-environment node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const CLIENT = path.resolve(__dirname, '../..');
const ORIGIN = 'https://example.com';

type Files = Record<string, string>;

/** An export with one script, one sound, a web manifest, and app icons. */
function exported(version: string, manifestBody = `{"name":"Modern Mahjong ${version}"}`): Files {
  return {
    '/index.html': `<script src="/_expo/static/js/web/entry-${version}.js" defer></script>`,
    [`/_expo/static/js/web/entry-${version}.js`]: `entry ${version}`,
    [`/assets/sounds/tile-${version}.mp3`]: '0123456789',
    '/assets/sounds/shared.mp3': 'the same in every build',
    '/manifest.webmanifest': manifestBody,
    '/icons/icon-192.png': `icon-192-${version}`,
    '/icons/icon-1024.png': 'icon-1024-shared',
    '/icons/icon-maskable.png': 'icon-maskable-shared',
  };
}

/** Run the real build step over `files` and return the export it leaves, by path. */
function buildExport(files: Files, runs = 1): Files {
  const dist = fs.mkdtempSync(path.join(os.tmpdir(), 'mj-sw-'));
  try {
    for (const [file, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(dist, file)), { recursive: true });
      fs.writeFileSync(path.join(dist, file), text);
    }
    for (let run = 0; run < runs; run++) {
      execFileSync(process.execPath, [path.join(CLIENT, 'scripts/build-sw.mjs'), dist], {
        stdio: 'pipe',
      });
    }
    return Object.fromEntries(
      fs
        .readdirSync(dist, { recursive: true, encoding: 'utf8' })
        .filter((file) => fs.statSync(path.join(dist, file)).isFile())
        .map((file) => [`/${file}`, fs.readFileSync(path.join(dist, file), 'utf8')]),
    );
  } finally {
    fs.rmSync(dist, { recursive: true });
  }
}

/** The worker that build step writes. */
const buildWorker = (files: Files): string => buildExport(files)['/sw.js'] ?? '';

const pathOf = (url: string) => new URL(url, ORIGIN).pathname;

class FakeCache {
  readonly files = new Map<string, Response>();
  async put(url: string, res: Response) {
    this.files.set(pathOf(url), res);
  }
  async match(url: string) {
    return this.files.get(pathOf(url))?.clone();
  }
}

/** Cache Storage as the spec has it: `keys()` and `match()` go through caches oldest first. */
class FakeCaches {
  readonly stores = new Map<string, FakeCache>();
  async open(name: string) {
    const cache = this.stores.get(name) ?? new FakeCache();
    this.stores.set(name, cache);
    return cache;
  }
  async keys() {
    return [...this.stores.keys()];
  }
  async delete(name: string) {
    return this.stores.delete(name);
  }
  async match(url: string, options?: { cacheName: string }) {
    for (const [name, cache] of this.stores) {
      if (options && options.cacheName !== name) continue;
      const hit = await cache.match(url);
      if (hit) return hit;
    }
    return undefined;
  }
}

interface FetchEventRequest {
  url: string;
  method: string;
  mode: string;
  headers: Headers;
}

let caches: FakeCaches;
/** What the server has right now, or `null` while the device is offline. */
let site: Files | null;
let requests: string[];

function startWorker(source: string, statusFor?: (pathname: string) => number) {
  const listeners = new Map<string, (event: object) => void>();
  vm.runInNewContext(source, {
    Infinity,
    Response,
    URL,
    caches,
    fetch: async (target: string | FetchEventRequest) => {
      if (!site) throw new TypeError('Failed to fetch');
      const pathname = pathOf(typeof target === 'string' ? target : target.url);
      requests.push(pathname);
      const page = pathname.endsWith('/') ? `${pathname}index.html` : pathname;
      const isPage = page.endsWith('.html') || !(page in site);
      const type = isPage ? 'text/html; charset=utf-8' : 'application/octet-stream';
      return new Response(site[page] ?? site['/index.html'], {
        status: statusFor?.(pathname) ?? 200,
        headers: { 'Content-Type': type },
      });
    },
    self: {
      location: { origin: ORIGIN },
      addEventListener: (name: string, fn: (event: object) => void) => listeners.set(name, fn),
      clients: { claim: async () => {} },
    },
  });
  const dispatch = (type: string, event: object = {}) => {
    let answer: Promise<Response> | undefined;
    const take = (promise: Promise<Response>) => {
      answer = promise;
    };
    listeners.get(type)?.({ ...event, waitUntil: take, respondWith: take });
    return answer;
  };
  return {
    install: () => dispatch('install'),
    activate: () => dispatch('activate'),
    /** The worker's answer, or `undefined` when it leaves the request to the browser. */
    request: (url: string, init: Partial<FetchEventRequest> = {}) =>
      dispatch('fetch', {
        request: {
          url: new URL(url, ORIGIN).href,
          method: 'GET',
          mode: 'no-cors',
          headers: new Headers(),
          ...init,
        },
      }),
  };
}

async function deploy(version: string) {
  site = exported(version);
  const worker = startWorker(buildWorker(site));
  await worker.install();
  return worker;
}

/** What each cache holds, oldest first. */
const held = () => [...caches.stores.values()].map((cache) => [...cache.files.keys()].sort());

const filesOf = (version: string) =>
  ['/', ...Object.keys(exported(version)).filter((file) => file !== '/index.html')].sort();

beforeEach(() => {
  caches = new FakeCaches();
  requests = [];
});

afterEach(() => {
  site = null;
});

describe('script names (scripts/build-sw.mjs)', () => {
  const JS = '/_expo/static/js/web';
  const metroEntry = `${JS}/entry-${'e'.repeat(32)}.js`;
  const metro = (scenes: string): Files => ({
    '/index.html': `<script src="${metroEntry}" defer></script>`,
    '/replays/[id].html': `<script src="${metroEntry}" defer></script>`,
    [metroEntry]: `load("${JS}/scenes-${scenes}.js")`,
    [`${JS}/scenes-${scenes}.js`]: `scenes ${scenes}`,
    '/assets/sounds/shared.mp3': '0123456789',
  });
  const entryOf = (built: Files) =>
    Object.keys(built).find((file) => file.startsWith(`${JS}/entry-`)) ?? '';

  it('gives the entry script a new name whenever the scripts it loads change', () => {
    const [one, two] = [buildExport(metro('1')), buildExport(metro('2'))];
    expect(entryOf(one)).toMatch(/\/entry-[0-9a-f]{32}\.js$/);
    expect(new Set([metroEntry, entryOf(one), entryOf(two)]).size).toBe(3);
    for (const built of [one, two]) {
      for (const file of ['/index.html', '/replays/[id].html', '/sw.js']) {
        expect(built[file], file).toContain(entryOf(built));
        expect(built[file], file).not.toContain(metroEntry);
      }
      expect(Object.keys(built)).toHaveLength(6);
    }
    expect(two).toHaveProperty([`${JS}/scenes-2.js`]);
    expect(two).toHaveProperty(['/assets/sounds/shared.mp3']);
  });

  it('names the same bytes the same way, however often it runs', () => {
    expect(buildExport(metro('1'), 2)).toEqual(buildExport(metro('1')));
  });
});

describe('offline service worker (public/sw.js)', () => {
  it('installs the page with every script and asset of its build', async () => {
    await deploy('a');
    expect(held()).toEqual([filesOf('a')]);
  });

  it('serves complete articles and their assets offline, including edited pages on a new build', async () => {
    const articles: Files = {
      ...exported('a'),
      '/how-to-play/index.html': '<main id="guide">Learn</main>',
      '/scoring/index.html': '<main id="guide">Score</main>',
      '/zh-HK/scoring/index.html': '<main id="guide">計番表</main>',
      '/zh-Hans/how-to-play/index.html': '<main id="guide">玩法规则</main>',
      '/rules.css': 'body{color:ivory}',
      '/winning-hand.svg': '<svg/>',
    };
    site = articles;
    const original = buildWorker(articles);
    const worker = startWorker(original);
    await worker.install();
    site = null;
    for (const path of ['/scoring', '/scoring/?lang=en', '/scoring/index.html']) {
      const article = await worker.request(path, { mode: 'navigate' });
      expect(await article?.text()).toContain('Score');
    }
    expect(await (await worker.request('/how-to-play/', { mode: 'navigate' }))?.text()).toContain(
      'Learn',
    );
    expect(await (await worker.request('/rules.css'))?.text()).toContain('ivory');
    expect(await (await worker.request('/winning-hand.svg'))?.text()).toContain('<svg');
    expect(
      await (await worker.request('/zh-HK/scoring?from=lobby', { mode: 'navigate' }))?.text(),
    ).toContain('計番表');
    expect(
      await (await worker.request('/zh-Hans/how-to-play/index.html', { mode: 'navigate' }))?.text(),
    ).toContain('玩法规则');
    expect(await (await worker.request('/scoring-extra', { mode: 'navigate' }))?.text()).toContain(
      'entry-a',
    );

    site = { ...articles, '/scoring/index.html': '<main id="guide">Revised</main>' };
    const revised = buildWorker(site);
    expect(revised).not.toBe(original);
    await startWorker(revised).install();
    site = null;
    expect(await (await worker.request('/scoring/', { mode: 'navigate' }))?.text()).toContain(
      'Revised',
    );
  });

  it('does not install a fallback app shell as an offline guide', async () => {
    const worker = startWorker(
      buildWorker({ ...exported('a'), '/scoring/index.html': '<main id="guide">Score</main>' }),
    );
    site = exported('a');
    await expect(worker.install()).rejects.toThrow('/scoring/ is not on the server');
    expect(await caches.keys()).toEqual([]);
  });

  it('refuses to install a build that is only partly on the server', async () => {
    const worker = startWorker(buildWorker(exported('a')));
    site = exported('a');
    delete site['/_expo/static/js/web/entry-a.js'];
    await expect(worker.install()).rejects.toThrow('entry-a.js is not on the server');
    expect(await caches.keys()).toEqual([]);
  });

  it("refuses to pair its files with another deploy's page", async () => {
    const worker = startWorker(buildWorker(exported('a')));
    site = { ...exported('a'), '/index.html': exported('b')['/index.html']! };
    await expect(worker.install()).rejects.toThrow('another deploy');
    expect(await caches.keys()).toEqual([]);
  });

  it('deletes only the failed build cache when an update fails mid-install', async () => {
    await (await deploy('a')).activate();
    const [existingKey] = await caches.keys();
    const workerB = startWorker(buildWorker(exported('b')));
    site = exported('b');
    delete site['/_expo/static/js/web/entry-b.js'];
    await expect(workerB.install()).rejects.toThrow('entry-b.js is not on the server');
    expect(await caches.keys()).toEqual([existingKey]);
    expect(held()).toEqual([filesOf('a')]);
  });

  it('refuses to install before the build step has filled it in', async () => {
    const worker = startWorker(fs.readFileSync(path.join(CLIENT, 'public/sw.js'), 'utf8'));
    site = exported('a');
    await expect(worker.install()).rejects.toThrow('another deploy');
  });

  it('downloads only changed hashed files and refreshes unhashed PWA files', async () => {
    await (await deploy('a')).activate();
    requests = [];
    await deploy('b');
    expect(requests).toContain('/_expo/static/js/web/entry-b.js');
    expect(requests).toContain('/manifest.webmanifest');
    expect(requests).toContain('/icons/icon-192.png');
    expect(requests).not.toContain('/assets/sounds/shared.mp3');
    expect(held()).toEqual([filesOf('a'), filesOf('b')]);
  });

  it('keeps the builds that open tabs can be running on, and no others', async () => {
    const worker = await deploy('a');
    await worker.activate();
    await deploy('b');
    // Reloaded, a tab runs on the new build while the first worker is still in charge.
    const page = await worker.request('/tiles', { mode: 'navigate' })!;
    expect(await page.text()).toContain('entry-b.js');

    await deploy('c');
    const script = await worker.request('/_expo/static/js/web/entry-b.js')!;
    expect(await script.text()).toBe('entry b');

    const latest = await deploy('d');
    expect(held()).toEqual([filesOf('a'), filesOf('c'), filesOf('d')]);
    await latest.activate();
    expect(held()).toEqual([filesOf('d')]);
  });

  it('clears the caches of the worker it replaces, but not a newer build still downloading', async () => {
    await caches.open('mj-static-v3');
    await caches.open('mj-pages-v3');
    const worker = await deploy('a');
    const newer = await caches.open('mj-build-newer');
    await worker.activate();
    expect([...caches.stores.values()]).toContain(newer);
    expect(held()).toEqual([filesOf('a'), []]);
  });

  it('preserves the previous complete build when an incomplete partial cache exists', async () => {
    await (await deploy('a')).activate();
    const [keyA] = await caches.keys();
    await deploy('b');
    const keyB = (await caches.keys()).find((k) => k !== keyA)!;

    // Simulate a stray incomplete cache without '/' (e.g. killed tab or older worker).
    const partial = await caches.open('mj-build-c-partial');
    await partial.put(
      '/_expo/static/js/web/entry-c.js',
      new Response('entry c', { headers: { 'Content-Type': 'application/octet-stream' } }),
    );

    // Installing build d must count only complete builds in the retention window,
    // so mj-build-c-partial never displaces mj-build-b.
    await deploy('d');
    const keysAfterD = await caches.keys();
    expect(keysAfterD).toContain(keyA);
    expect(keysAfterD).toContain(keyB);
    expect(keysAfterD).toContain('mj-build-c-partial');
    expect(keysAfterD).toHaveLength(4);

    // Installing build e evicts only the intermediate complete build (b),
    // keeping oldest complete (a), latest prior complete (d), partial (c), and (e).
    const keyD = keysAfterD.find((k) => k !== keyA && k !== keyB && k !== 'mj-build-c-partial')!;
    await deploy('e');
    const keysAfterE = await caches.keys();
    expect(keysAfterE).toContain(keyA);
    expect(keysAfterE).not.toContain(keyB);
    expect(keysAfterE).toContain('mj-build-c-partial');
    expect(keysAfterE).toContain(keyD);
    expect(keysAfterE).toHaveLength(4);
  });

  it('preserves the active build and an incomplete newer cache during activate()', async () => {
    await (await deploy('a')).activate();
    const [keyA] = await caches.keys();
    const workerB = await deploy('b');
    const keyB = (await caches.keys()).find((k) => k !== keyA)!;
    const partial = await caches.open('mj-build-c-partial');
    await partial.put(
      '/_expo/static/js/web/entry-c.js',
      new Response('entry c', { headers: { 'Content-Type': 'application/octet-stream' } }),
    );

    await workerB.activate();
    expect(await caches.keys()).toEqual([keyB, 'mj-build-c-partial']);
  });

  it('goes back to the build before it when a deploy is rolled back', async () => {
    await (await deploy('a')).activate();
    await deploy('b');
    const worker = await deploy('a');
    await worker.activate();
    expect(held()).toEqual([filesOf('a')]);
    site = null;
    const page = await worker.request('/', { mode: 'navigate' })!;
    expect(await page.text()).toContain('entry-a.js');
  });

  it('opens pages from the network, and from the newest whole build when offline', async () => {
    const worker = await deploy('a');
    await worker.activate();
    const open = async (url: string) => (await worker.request(url, { mode: 'navigate' })!).text();

    site = exported('b');
    expect(await open('/')).toContain('entry-b.js');
    await caches.open('mj-build-half-downloaded');
    site = null;
    expect(await open('/')).toContain('entry-a.js');
    expect(await open('/replays?share=abc')).toContain('entry-a.js');
    await deploy('b');
    site = null;
    expect(await open('/')).toContain('entry-b.js');
  });

  it('serves its files whole or by byte range', async () => {
    const worker = await deploy('a');
    site = null;
    const get = async (range?: string) => {
      const res = await worker.request('/assets/sounds/tile-a.mp3', {
        headers: new Headers(range ? { Range: range } : {}),
      })!;
      return [res.status, res.headers.get('Content-Range'), await res.text()];
    };
    expect(await get()).toEqual([200, null, '0123456789']);
    expect(await get('bytes=2-4')).toEqual([206, 'bytes 2-4/10', '234']);
    expect(await get('bytes=7-')).toEqual([206, 'bytes 7-9/10', '789']);
    expect(await get('bytes=7-99')).toEqual([206, 'bytes 7-9/10', '789']);
    expect(await get('bytes=10-')).toEqual([416, 'bytes */10', '']);
    // A server may answer a range it doesn't support with the whole file.
    expect(await get('bytes=-3')).toEqual([200, null, '0123456789']);
  });

  it('serves /manifest.webmanifest and /icons/* offline from the build cache', async () => {
    const worker = await deploy('a');
    await worker.activate();
    site = null;

    const manifest = await worker.request('/manifest.webmanifest')!;
    expect(manifest.status).toBe(200);
    expect(await manifest.text()).toBe('{"name":"Modern Mahjong a"}');

    const icon192 = await worker.request('/icons/icon-192.png')!;
    expect(icon192.status).toBe(200);
    expect(await icon192.text()).toBe('icon-192-a');

    const icon1024 = await worker.request('/icons/icon-1024.png')!;
    expect(icon1024.status).toBe(200);
    expect(await icon1024.text()).toBe('icon-1024-shared');

    const maskable = await worker.request('/icons/icon-maskable.png')!;
    expect(maskable.status).toBe(200);
    expect(await maskable.text()).toBe('icon-maskable-shared');
  });

  it('refuses to install when /manifest.webmanifest or an icon is missing on the server', async () => {
    const workerManifest = startWorker(buildWorker(exported('a')));
    site = exported('a');
    delete site['/manifest.webmanifest'];
    await expect(workerManifest.install()).rejects.toThrow(
      '/manifest.webmanifest is not on the server',
    );
    expect(await caches.keys()).toEqual([]);

    const workerIcon = startWorker(buildWorker(exported('a')));
    site = exported('a');
    delete site['/icons/icon-192.png'];
    await expect(workerIcon.install()).rejects.toThrow('/icons/icon-192.png is not on the server');
    expect(await caches.keys()).toEqual([]);
  });

  it('changes build id and refetches updated unhashed manifest/icon bytes across deploys', async () => {
    const siteA = exported('a', '{"name":"Old Name"}');
    const sourceA = buildWorker(siteA);
    site = siteA;
    const workerA = startWorker(sourceA);
    await workerA.install();
    await workerA.activate();

    const siteB: Files = {
      ...siteA,
      '/manifest.webmanifest': '{"name":"New Name"}',
      '/icons/icon-192.png': 'icon-192-updated',
    };
    const sourceB = buildWorker(siteB);
    expect(sourceB).not.toBe(sourceA);

    requests = [];
    site = siteB;
    const workerB = startWorker(sourceB);
    await workerB.install();
    await workerB.activate();

    expect(requests).toContain('/manifest.webmanifest');
    expect(requests).toContain('/icons/icon-192.png');
    expect(requests).not.toContain('/assets/sounds/shared.mp3');

    site = null;
    expect(await (await workerB.request('/manifest.webmanifest')!).text()).toBe(
      '{"name":"New Name"}',
    );
    expect(await (await workerB.request('/icons/icon-192.png')!).text()).toBe('icon-192-updated');
  });

  it('handles minimal exports without manifest.webmanifest or icons/', async () => {
    const minimal: Files = {
      '/index.html': '<script src="/_expo/static/js/web/entry-min.js" defer></script>',
      '/_expo/static/js/web/entry-min.js': 'entry min',
      '/assets/sounds/shared.mp3': 'audio',
    };
    site = minimal;
    const worker = startWorker(buildWorker(minimal));
    await worker.install();
    expect(held()).toEqual([
      ['/', '/_expo/static/js/web/entry-min.js', '/assets/sounds/shared.mp3'],
    ]);
  });

  it('precaches every icon referenced by the real public/manifest.webmanifest', () => {
    const manifestRaw = fs.readFileSync(path.join(CLIENT, 'public/manifest.webmanifest'), 'utf8');
    const manifest = JSON.parse(manifestRaw) as { icons: Array<{ src: string }> };
    const fixture: Files = {
      '/index.html': '<script src="/_expo/static/js/web/entry-real.js" defer></script>',
      '/_expo/static/js/web/entry-real.js': 'entry real',
      '/assets/sounds/shared.mp3': 'audio',
      '/manifest.webmanifest': manifestRaw,
    };
    for (const icon of manifest.icons) {
      const iconPath = path.join(CLIENT, 'public', icon.src.replace(/^\//, ''));
      expect(fs.existsSync(iconPath)).toBe(true);
      fixture[icon.src] = fs.readFileSync(iconPath).toString('base64');
    }
    const source = buildWorker(fixture);
    expect(source).toContain('"/manifest.webmanifest"');
    for (const icon of manifest.icons) {
      expect(source).toContain(`"${icon.src}"`);
    }
  });

  it('leaves every other request to the browser', async () => {
    const worker = await deploy('a');
    expect(worker.request('/lobbies')).toBeUndefined();
    expect(worker.request('/iconsfoo')).toBeUndefined();
    expect(worker.request('/manifest.json')).toBeUndefined();
    expect(worker.request('/stats/event', { method: 'POST' })).toBeUndefined();
    expect(worker.request('https://server.example/assets/x.png')).toBeUndefined();
  });

  it('preserves unrelated origin caches across activate() and ignores them in openPage()', async () => {
    const otherBefore = await caches.open('other-app-v1');
    await otherBefore.put(
      '/',
      new Response('other app shell before', { headers: { 'Content-Type': 'text/html' } }),
    );
    const worker = await deploy('a');
    const [keyA] = await caches
      .keys()
      .then((keys) => keys.filter((k) => k.startsWith('mj-build-')));
    const mjOther = await caches.open('mj-other-feature');
    await mjOther.put('/note', new Response('keep me'));
    const otherAfter = await caches.open('other-app-v2');
    await otherAfter.put(
      '/',
      new Response('other app shell after', { headers: { 'Content-Type': 'text/html' } }),
    );

    await worker.activate();
    expect(await caches.keys()).toEqual(['other-app-v1', keyA, 'mj-other-feature', 'other-app-v2']);

    site = null;
    const page = await worker.request('/', { mode: 'navigate' })!;
    expect(await page.text()).toContain('entry-a.js');
  });

  it('cleans stray partial build caches when ours was evicted before activate()', async () => {
    await caches.open('other-app-v1');
    const worker = await deploy('a');
    const [keyA] = (await caches.keys()).filter((k) => k.startsWith('mj-build-'));
    const partial = await caches.open('mj-build-stray-partial');
    await partial.put(
      '/_expo/static/js/web/entry-b.js',
      new Response('entry b', { headers: { 'Content-Type': 'application/octet-stream' } }),
    );

    // Simulate browser storage eviction dropping our own cache before activate().
    await caches.delete(keyA!);
    await worker.activate();
    expect(await caches.keys()).toEqual(['other-app-v1']);
  });

  it('rejects install() and deletes its partial cache when "/" returns a non-2xx status', async () => {
    await (await deploy('a')).activate();
    const [keyA] = await caches.keys();
    site = exported('b');
    const workerB = startWorker(buildWorker(site), (pathname) => (pathname === '/' ? 503 : 200));

    await expect(workerB.install()).rejects.toThrow('page fetch failed');
    expect(await caches.keys()).toEqual([keyA]);
    expect(held()).toEqual([filesOf('a')]);
  });
});
