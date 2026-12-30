import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';

/**
 * Pins the parts of CI whose mistakes otherwise show up as a green check, a
 * lost deploy or a red `main`: the `ci-ok` gate, the deployment targets
 * and the Dependabot guard.
 */

const windows = process.platform === 'win32';
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const read = (path: string) => readFileSync(join(REPO_ROOT, path), 'utf8');

/** Raw YAML of every job in a workflow, keyed by job id. */
function jobs(workflow: string): Record<string, string> {
  const parts = (read(`.github/workflows/${workflow}`).split(/^jobs:\n/m)[1] ?? '').split(
    /^ {2}([\w-]+):\n/m,
  );
  const byId: Record<string, string> = {};
  for (let i = 1; i < parts.length; i += 2) byId[parts[i]!] = parts[i + 1]!;
  return byId;
}

/** The `run: |` script of a named step. */
function runBlock(job: string, step: string): string {
  const [, afterName] = job.split(`- name: ${step}\n`);
  const [, afterRun] = (afterName ?? '').split(/^ {8}run: \|\n/m);
  return (/^(?: {10}.*\n|\n)*/.exec(afterRun ?? '')?.[0] ?? '').replace(/^ {10}/gm, '');
}

const needs = (job: string) => (/^ {4}needs: \[(.*)\]$/m.exec(job)?.[1] ?? '').split(', ');

const ci = jobs('ci.yml');

describe.skipIf(windows)('ci-ok gate', () => {
  const { deploy, 'ci-ok': gate, ...checks } = ci as Record<'deploy' | 'ci-ok', string>;

  test('always runs, after every job except the deploy it guards', () => {
    expect(gate).toMatch(/^ {4}if: always\(\)$/m);
    expect(needs(gate).sort()).toEqual(Object.keys(checks).sort());
  });

  test('the check that the branch ruleset requires cannot be skipped by a failed test job', () => {
    const job = ci['build-server']!;
    expect(job).toMatch(/^ {4}if: always\(\) && /m);
    expect(job).toMatch(
      /steps:\n {6}- name: Require the test job\n {8}if: needs\.test\.result != 'success'\n/,
    );
    expect(runBlock(job, 'Require the test job')).toMatch(/^exit 1$/m);
  });

  test('the e2e shards start alongside the unit tests, when the path filter wants them', () => {
    const job = ci['e2e-shard']!;
    expect(needs(job)).toEqual(['changes']);
    expect(job).toMatch(/^ {4}if: needs\.changes\.outputs\.client == 'true'$/m);
  });

  test('only the e2e exports reuse Metro transforms, and only main saves them', () => {
    const steps = ci['e2e-shard']!.split(/^ {6}- /m);
    const at = (text: string) => steps.findIndex((step) => step.includes(text));
    const [restore, exported, save] = [
      at('uses: actions/cache/restore@'),
      at('run: pnpm --filter @mahjong/client export-web'),
      at('uses: actions/cache/save@'),
    ];
    expect(restore).toBeGreaterThan(0);
    expect([exported, save]).toEqual([restore + 1, restore + 2]);

    const path = /^ {10}path: .*runner\.temp \}\}\/metro-cache$/m;
    for (const step of [steps[restore]!, steps[save]!]) {
      expect(step).toMatch(path);
      expect(step).toMatch(/^ {8}continue-on-error: true$/m);
      expect(step).toMatch(/^ {8}timeout-minutes: \d+$/m);
    }
    expect(steps[restore]).not.toContain('restore-keys');
    expect(steps[exported]).toMatch(/^ {10}TMPDIR: .*runner\.temp \}\}$/m);
    for (const condition of [
      "github.event_name == 'push' && github.ref == 'refs/heads/main' &&",
      "matrix.shard == 1 && steps.metro-cache.outputs.cache-hit != 'true'",
    ])
      expect(steps[save]).toContain(condition);

    const others = [
      ...Object.entries(ci).filter(([id]) => id !== 'e2e-shard'),
      ...Object.entries(jobs('deploy.yml')),
    ];
    expect(others.filter(([, job]) => /metro-|TMPDIR/.test(job)).map(([id]) => id)).toEqual([]);
  });

  const client = { code: 'true', client: 'true', docs: 'false' };
  const server = { code: 'true', client: 'false', docs: 'false' };
  const docsOnly = { code: 'false', client: 'false', docs: 'true' };
  const allSkipped = {
    docs: 'skipped',
    test: 'skipped',
    'build-server': 'skipped',
    'e2e-shard': 'skipped',
    lighthouse: 'skipped',
  };
  const allPassed = {
    changes: 'success',
    docs: 'skipped',
    test: 'success',
    'build-server': 'success',
    'e2e-shard': 'success',
    lighthouse: 'success',
  };
  const noBrowser = { 'e2e-shard': 'skipped', lighthouse: 'skipped' };

  test.each<[string, Record<string, string>, Record<string, string>, 'green' | 'red']>([
    ['client change', client, {}, 'green'],
    ['server change', server, noBrowser, 'green'],
    ['docs change', docsOnly, { ...allSkipped, docs: 'success' }, 'green'],
    ['broken doc link', docsOnly, { ...allSkipped, docs: 'failure' }, 'red'],
    [
      'failed unit test',
      client,
      { test: 'failure', 'build-server': 'failure', ...noBrowser },
      'red',
    ],
    [
      'failed unit test beside green e2e shards',
      client,
      { test: 'failure', 'build-server': 'failure', lighthouse: 'skipped' },
      'red',
    ],
    ['failed e2e shard', client, { 'e2e-shard': 'failure' }, 'red'],
    ['failed Lighthouse budget', client, { lighthouse: 'failure' }, 'red'],
    ['browser jobs skipped for a client change', client, noBrowser, 'red'],
    ['cancelled run', client, { 'e2e-shard': 'cancelled', lighthouse: 'cancelled' }, 'red'],
    ['broken path filter', {}, { ...allSkipped, changes: 'failure' }, 'red'],
  ])('%s', (_name, flags, results, verdict) => {
    const script = runBlock(gate, 'Check every job').replace(
      /\$\{\{ needs\.([\w-]+)\.(?:outputs\.(\w+)|result) \}\}/g,
      (_expression, job: string, flag?: string) =>
        (flag ? flags[flag] : { ...allPassed, ...results }[job]) ?? '',
    );
    const { status } = spawnSync('bash', ['-e', '-c', script]);
    expect(status).toBe(verdict === 'green' ? 0 : 1);
  });

  test('production deploys only from a push that passed ci-ok', () => {
    expect(needs(deploy)).toContain('ci-ok');
    expect(deploy).toContain("needs.ci-ok.result == 'success'");
    expect(deploy).toContain("github.event_name == 'push'");
    expect(read('.github/workflows/deploy.yml')).not.toMatch(/^ {2}push:/m);
  });

  test('runs on main finish, and cover the commits whose waiting run was replaced', () => {
    expect(read('.github/workflows/ci.yml')).toContain(
      "cancel-in-progress: ${{ github.ref != 'refs/heads/main' }}",
    );
    expect(ci.changes).toContain('branch=main&event=push&status=success&per_page=1');
    expect(ci.changes).toContain('base: ${{ steps.green.outputs.sha }}\n');
  });
});

test('Dependabot leaves the versions that the Expo SDK pins alone', () => {
  const rules = [
    ...read('.github/dependabot.yml').matchAll(
      /dependency-name: "(.+)"\n +update-types: \[(.+)\]/g,
    ),
  ].map(([, name, types]) => ({
    name: new RegExp(`^${name!.replaceAll('*', '.*')}$`),
    minor: types!.includes('semver-minor') && types!.includes('semver-major'),
  }));
  const { dependencies } = JSON.parse(read('apps/client/package.json')) as {
    dependencies: Record<string, string>;
  };
  const pinned = JSON.parse(
    read('apps/client/node_modules/expo/bundledNativeModules.json'),
  ) as Record<string, string>;

  const pinnedHere = Object.keys(dependencies).filter((name) => name in pinned);
  expect(pinnedHere).toContain('react-native');
  expect(
    pinnedHere.filter((name) => !rules.some((rule) => rule.minor && rule.name.test(name))),
  ).toEqual([]);
});

test('production ships the web client and game server without publishing Android builds', () => {
  const deploy = jobs('deploy.yml');
  expect(deploy['deploy-client']).toContain('pnpm --filter @mahjong/client export-web');
  expect(deploy['deploy-client']).toContain('pages deploy');
  expect(deploy['deploy-server']).toContain('wrangler-action');
  for (const file of readdirSync(join(REPO_ROOT, '.github/workflows'))) {
    if (!/\.ya?ml$/.test(file)) continue;
    expect(read(`.github/workflows/${file}`)).not.toMatch(
      /\.apk\b|\.aab\b|android-emulator-runner|--platform[= ]android\b/i,
    );
  }
});
