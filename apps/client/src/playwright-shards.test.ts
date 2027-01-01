import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, test, vi } from 'vitest';
import config from '../playwright.config';

/**
 * Guards the hand-balanced shard lists in `apps/client/playwright.config.ts`.
 * Each shard names its spec files; the last one runs every file left over.
 *
 * Mistakes that CI wouldn't show:
 *   - A shard that the workflow doesn't start never runs its specs.
 *   - A spec in two lists runs twice and slows both shards.
 *   - A listed spec that was renamed moves to the last shard, and the
 *     old entry does nothing.
 */

const __dirname = dirname(fileURLToPath(import.meta.url));
const E2E_DIR = resolve(__dirname, '..', 'e2e');

const shards = (config.projects ?? []).filter((p) => p.name?.startsWith('shard-'));

describe('Playwright shard configuration', () => {
  test('CI starts a job for every shard', () => {
    const workflow = readFileSync(resolve(__dirname, '../../../.github/workflows/ci.yml'), 'utf8');
    const matrix = workflow.match(/^ {8}shard: \[(.+)\]$/m)?.[1]?.split(', ');
    expect(shards.map((p) => p.name)).toEqual(matrix?.map((n) => `shard-${n}`));
    expect(workflow).toContain('e2e --project=shard-${{ matrix.shard }}\n');
  });

  test('no spec is assigned to two shards', () => {
    const assigned = shards.flatMap((p) =>
      Array.isArray(p.testMatch) ? (p.testMatch as string[]) : [],
    );
    const seen = new Set<string>();
    const dups: string[] = [];
    for (const spec of assigned) {
      if (seen.has(spec)) dups.push(spec);
      seen.add(spec);
    }
    expect(dups).toEqual([]);
  });

  test('every spec listed in a shard exists in e2e/', () => {
    const missing: string[] = [];
    for (const project of shards) {
      const list = Array.isArray(project.testMatch) ? (project.testMatch as string[]) : [];
      for (const spec of list) {
        if (!existsSync(join(E2E_DIR, spec))) {
          missing.push(`${project.name}: ${spec}`);
        }
      }
    }
    expect(missing).toEqual([]);
  });

  test('every spec file in e2e/ is covered by exactly one project', () => {
    const onDisk = readdirSync(E2E_DIR).filter((f) => f.endsWith('.spec.ts') && !f.startsWith('_'));
    const assigned = new Set(
      shards.flatMap((p) => (Array.isArray(p.testMatch) ? (p.testMatch as string[]) : [])),
    );
    // The last shard ignores the files the others list and runs the rest.
    const ignored = shards.at(-1)?.testIgnore;
    const ignoredByLast = new Set(Array.isArray(ignored) ? (ignored as string[]) : []);

    const orphaned: string[] = [];
    for (const spec of onDisk) {
      const coverage = (assigned.has(spec) ? 1 : 0) + (ignoredByLast.has(spec) ? 0 : 1);
      if (coverage !== 1) orphaned.push(`${spec}: ${coverage} shards`);
    }
    expect(orphaned).toEqual([]);
  });
});

describe('Playwright specs do not depend on the day they run', () => {
  // `/puzzle` deals are seeded from today's date: on 2026-12-24 an unpinned spec
  // met its first limit hand and turned every open PR red.
  test('every test that reaches /puzzle pins its date', () => {
    const unpinned: string[] = [];
    let puzzleTests = 0;
    for (const spec of readdirSync(E2E_DIR).filter((f) => f.endsWith('.spec.ts'))) {
      const [, ...tests] = readFileSync(join(E2E_DIR, spec), 'utf8').split(/^\s*test\(/m);
      for (const body of tests) {
        if (!/puzzle/.test(body)) continue;
        puzzleTests++;
        if (!body.includes('pinPuzzleDate('))
          unpinned.push(`${spec}: ${body.trim().split('\n')[0]}`);
      }
    }
    expect(unpinned).toEqual([]);
    expect(puzzleTests).toBeGreaterThan(0);
  });
});

describe('Playwright settings from the environment', () => {
  afterEach(() => vi.unstubAllEnvs());

  const configWith = async (env: Record<string, string | undefined>) => {
    for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
    vi.resetModules();
    return (await import('../playwright.config')).default;
  };

  test('Chromium draws in software unless PW_GPU asks for Vulkan', async () => {
    const args = async (gpu: string | undefined) =>
      (await configWith({ PW_GPU: gpu })).use?.launchOptions?.args;
    const software = [
      '--disable-dev-shm-usage',
      '--disable-background-networking',
      '--no-first-run',
    ];
    expect(await args(undefined)).toEqual(software);
    expect(await args('vulkan')).toEqual([...software, '--enable-gpu', '--use-angle=vulkan']);
  });

  test('a failed CI shard uploads a report with a screenshot, and a trace of the retry', async () => {
    const ciConfig = await configWith({ CI: 'true' });
    expect(ciConfig.use).toMatchObject({ trace: 'on-first-retry', screenshot: 'only-on-failure' });
    expect(ciConfig.retries).toBeGreaterThan(0);
    expect(ciConfig.reporter).toContainEqual(['html']);
    const workflow = readFileSync(resolve(__dirname, '../../../.github/workflows/ci.yml'), 'utf8');
    expect(workflow).toMatch(
      /- name: Upload Playwright report\n {8}if: always\(\)\n(?: {8,}.*\n)*? {10}path: apps\/client\/playwright-report\/\n/,
    );
  });
});
