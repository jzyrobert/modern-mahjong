#!/usr/bin/env node
/**
 * Tell the exported service worker which files make up this build. Metro names
 * them by content hash, so the list only exists once `expo export` has run;
 * `pnpm export-web` calls this right after it.
 *
 *   node scripts/build-sw.mjs [dist]
 */
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const clientRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.resolve(clientRoot, process.argv[2] ?? 'dist');

const files = ['_expo/static', 'assets']
  .flatMap((dir) =>
    readdirSync(path.join(dist, dir), { recursive: true }).map((f) => path.join(dir, f)),
  )
  .filter((file) => statSync(path.join(dist, file)).isFile())
  .map((file) => `/${file.split(path.sep).join('/')}`)
  .sort();

const template = readFileSync(path.join(clientRoot, 'public/sw.js'), 'utf8');
const placeholder = "{ id: 'unbuilt', files: [] }";
if (!template.includes(placeholder)) throw new Error(`public/sw.js has lost ${placeholder}`);

// Anything that changes what players get must change the id: it names the cache.
const id = createHash('sha256')
  .update(template)
  .update(readFileSync(path.join(dist, 'index.html')))
  .update(files.join('\n'))
  .digest('hex')
  .slice(0, 12);

writeFileSync(
  path.join(dist, 'sw.js'),
  template.replace(placeholder, () => JSON.stringify({ id, files })),
);
console.log(`sw.js: build ${id}, ${files.length} files`);
