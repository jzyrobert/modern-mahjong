#!/usr/bin/env node
/**
 * Tell the exported service worker which files make up this build. Their names
 * carry content hashes, so the list only exists once `expo export` has run;
 * `pnpm export-web` calls this right after it. It first corrects the one name
 * Metro gets wrong, the `entry` script's.
 *
 *   node scripts/build-sw.mjs [dist]
 */
import { createHash } from 'node:crypto';
import {
  existsSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const clientRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.resolve(clientRoot, process.argv[2] ?? 'dist');

// Metro names `entry` before it writes in the names of the lazy scripts it loads.
// After a change to a lazy script alone, a different `entry` ships under the old
// name, and devices and browser caches that hold the old one keep it. Name it by
// the bytes that ship.
const scriptDir = path.join(dist, '_expo/static/js/web');
for (const script of readdirSync(scriptDir)) {
  if (!/^entry-[0-9a-f]{32}\.js$/.test(script)) continue;
  const hash = createHash('sha256').update(readFileSync(path.join(scriptDir, script)));
  const named = `entry-${hash.digest('hex').slice(0, 32)}.js`;
  if (named === script) continue;
  renameSync(path.join(scriptDir, script), path.join(scriptDir, named));
  for (const page of readdirSync(dist, { recursive: true })) {
    if (!page.endsWith('.html')) continue;
    const html = readFileSync(path.join(dist, page), 'utf8');
    if (html.includes(script)) writeFileSync(path.join(dist, page), html.replaceAll(script, named));
  }
}

const hashedFiles = ['_expo/static', 'assets']
  .flatMap((dir) =>
    readdirSync(path.join(dist, dir), { recursive: true }).map((f) => path.join(dir, f)),
  )
  .filter((file) => statSync(path.join(dist, file)).isFile())
  .map((file) => `/${file.split(path.sep).join('/')}`);

// Unhashed PWA shell files so installed apps launch cleanly offline.
const unhashedFiles = [];
const iconsDir = path.join(dist, 'icons');
if (existsSync(iconsDir)) {
  for (const f of readdirSync(iconsDir, { recursive: true })) {
    const rel = path.join('icons', f);
    if (statSync(path.join(dist, rel)).isFile()) {
      unhashedFiles.push(`/${rel.split(path.sep).join('/')}`);
    }
  }
}
const manifestPath = path.join(dist, 'manifest.webmanifest');
if (existsSync(manifestPath) && statSync(manifestPath).isFile()) {
  unhashedFiles.push('/manifest.webmanifest');
}
// These guides have their own HTML. Fetch the canonical directory URLs that
// Pages serves without redirecting, and revision them by their exported bytes.
const guides = [
  ...['/', '/zh-HK/', '/zh-Hans/'].flatMap((root) => [`${root}how-to-play/`, `${root}scoring/`]),
  '/rules.css',
  '/winning-hand.svg',
];
const localFile = (url) => path.join(dist, url, url.endsWith('/') ? 'index.html' : '');
for (const url of guides) {
  if (existsSync(localFile(url))) unhashedFiles.push(url);
}
unhashedFiles.sort();

const files = [...hashedFiles, ...unhashedFiles].sort();

const template = readFileSync(path.join(clientRoot, 'public/sw.js'), 'utf8');
const placeholder = "{ id: 'unbuilt', files: [] }";
if (!template.includes(placeholder)) throw new Error(`public/sw.js has lost ${placeholder}`);

// Anything that changes what players get must change the id: it names the cache.
const hash = createHash('sha256')
  .update(template)
  .update(readFileSync(path.join(dist, 'index.html')))
  .update(files.join('\n'));
for (const file of unhashedFiles) {
  hash
    .update(file)
    .update('\0')
    .update(readFileSync(localFile(file)));
}
const id = hash.digest('hex').slice(0, 12);

writeFileSync(
  path.join(dist, 'sw.js'),
  template.replace(placeholder, () =>
    JSON.stringify({ id, files, guides: guides.filter((url) => files.includes(url)) }),
  ),
);
console.log(`sw.js: build ${id}, ${files.length} files`);
