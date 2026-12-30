import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const clientRoot = dirname(fileURLToPath(import.meta.url));

// Workers inherit this and reuse each other's compiled modules. Coverage goes
// without, because V8 counts less precisely in code loaded from the cache.
const coverage =
  process.env.NODE_V8_COVERAGE !== undefined ||
  process.argv.some((arg) => /^--coverage(?:[.=]|$)/.test(arg));
if (!coverage && process.env.NODE_DISABLE_COMPILE_CACHE === undefined) {
  process.env.NODE_COMPILE_CACHE ??= join(clientRoot, 'node_modules/.cache/vitest-compile');
}

// `scripts/run-bounded.mjs` sets this, and Vitest 2 doesn't read it.
const workerLimit = process.env.VITEST_MAX_WORKERS ?? '';
const workers = /^[1-9]\d*$/.test(workerLimit)
  ? { minWorkers: 1, maxWorkers: Number(workerLimit) }
  : {};

/**
 * Vitest config for the client app. Scoped narrowly to platform-agnostic
 * modules (`src/replay/**`, etc.) that the e2e suite already exercises
 * end-to-end but whose synthetic-stream and quota-prune edge cases are
 * cheaper to pin directly here.
 *
 * `environment: 'jsdom'` provides `localStorage` for the replay
 * storage layer. Native-only deps (e.g. `expo-clipboard`) get mocked
 * per-test rather than aliased away, so the same import paths the
 * production code uses keep working.
 *
 * Folders of plain logic run in `node`, which starts much faster. A test
 * there that needs the DOM can begin with `// @vitest-environment jsdom`.
 */
export default defineConfig({
  // Metro compiles JSX with the automatic runtime, so no module imports React.
  esbuild: { jsx: 'automatic' },
  // The routes under `app/` import through the tsconfig path `@/*`.
  resolve: { alias: { '@': clientRoot } },
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}'],
    pool: 'threads',
    ...workers,
    // The first match wins, so the exceptions that need the DOM come first.
    environmentMatchGlobs: [
      ['src/three/table/TableScene.test.ts', 'jsdom'],
      ['src/i18n/tutorial.test.ts', 'jsdom'],
      ['src/ui/match/use*.test.ts', 'jsdom'],
      ['src/ui/replay/chapters.test.ts', 'jsdom'],

      ['src/{ci,docs-links,playwright-shards,util}.test.ts', 'node'],
      ['src/i18n/*.test.ts', 'node'],
      ['src/three/core/{camera,sizing}.test.ts', 'node'],
      ['src/three/menu/{dice,layout}.test.ts', 'node'],
      ['src/three/settings/{colorMath,previewConfig}.test.ts', 'node'],
      ['src/three/table/*.test.ts', 'node'],
      ['src/ui/{calculator,match,puzzle,qr,replay,stats}/*.test.ts', 'node'],
    ],
  },
});
