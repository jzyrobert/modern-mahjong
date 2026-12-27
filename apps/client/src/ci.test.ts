import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

/**
 * Pins the parts of CI whose mistakes otherwise show up as a green check, a
 * lost deploy or a red `main`: the `ci-ok` gate, the deploy condition, the
 * Dependabot guard, and the shell that the Android workflows run (against
 * stand-ins for `adb`, `eas` and `gh`).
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

describe.skipIf(windows)('Android workflow scripts', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'mahjong-ci-'));
    mkdirSync(join(dir, 'bin'));
    fake('sleep', '');
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  /** Puts a stand-in for a command-line tool on the script's PATH. */
  function fake(name: string, body: string) {
    const path = join(dir, 'bin', name);
    writeFileSync(path, `#!/usr/bin/env bash\n${body}\n`);
    chmodSync(path, 0o755);
  }

  function run(script: string, args: string[] = [], env: Record<string, string> = {}) {
    const { status, stdout } = spawnSync('bash', ['-e', '-c', script, 'script', ...args], {
      cwd: dir,
      encoding: 'utf8',
      env: { ...process.env, ...env, DIR: dir, PATH: `${join(dir, 'bin')}:${process.env.PATH}` },
    });
    return { status, stdout };
  }

  describe('eas-local-build.sh', () => {
    const script = read('apps/client/scripts/eas-local-build.sh');
    const rateLimited =
      "Could not GET 'https://repo.maven.apache.org/x.pom'. Received status code 429 from server: Too Many Requests";

    /** `eas` prints `output` and fails for the first `failures` calls. */
    function build(output: string, failures: number) {
      fake(
        'eas',
        `echo "$*" >> "$DIR/calls"
if [ "$(wc -l < "$DIR/calls")" -le ${failures} ]; then echo "${output}"; exit 1; fi`,
      );
      const { status } = run(script, ['preview', './app.apk']);
      return { status, calls: readFileSync(join(dir, 'calls'), 'utf8').trim().split('\n') };
    }

    test('builds again after a rate-limited download', () => {
      const { status, calls } = build(rateLimited, 2);
      expect(status).toBe(0);
      expect(calls).toHaveLength(3);
      expect(calls[2]).toBe(
        'build --platform android --profile preview --local --non-interactive --output=./app.apk',
      );
    });

    test('gives up when downloads keep failing', () => {
      const { status, calls } = build(rateLimited, 9);
      expect(status).toBe(1);
      expect(calls).toHaveLength(3);
    });

    test('does not repeat a real build error', () => {
      const { status, calls } = build('Unsupported class file major version 69', 9);
      expect(status).toBe(1);
      expect(calls).toHaveLength(1);
    });
  });

  test('both Android builds retry downloads and share one Gradle cache entry', () => {
    const cacheKeys = ['react-native-cicd.yml', 'android-lifecycle-smoke.yml'].map((file) => {
      const workflow = read(`.github/workflows/${file}`);
      expect(workflow).toMatch(/^ {10}bash scripts\/eas-local-build\.sh /m);
      return /key: gradle-.*/.exec(workflow)?.[0];
    });
    expect(cacheKeys[0]).toBeDefined();
    expect(cacheKeys[1]).toBe(cacheKeys[0]);
  });

  test('the Latest label goes to the highest version, not to the build that finished last', () => {
    fake(
      'gh',
      `case "$*" in
  'release list'*) printf '%s\\n' v0.1.554 v0.1.1000 v0.1.556 ;;
  *) echo "$*" ;;
esac`,
    );
    const step = runBlock(
      jobs('react-native-cicd.yml')['build-and-deploy']!,
      '🏷️ Mark the newest version as Latest',
    );
    expect(run(step, [], { TAG: 'v0.1.554' }).stdout).toBe('release edit v0.1.1000 --latest\n');
    expect(run(step, [], { TAG: 'v0.1.1001' }).stdout).toBe('release edit v0.1.1001 --latest\n');
  });

  describe('Android smoke scripts', () => {
    /** A smoke script that gives a screen one second, which is plenty when the device answers at once. */
    const script = (name: string) =>
      read(`apps/client/scripts/${name}`).replace(/wait_for_ui \d+/g, 'wait_for_ui 1');

    beforeEach(() => {
      mkdirSync(join(dir, 'apps/client/scripts'), { recursive: true });
      copyFileSync(
        join(REPO_ROOT, 'apps/client/scripts/android-ui.sh'),
        join(dir, 'apps/client/scripts/android-ui.sh'),
      );
    });

    /**
     * A device whose screen shows one label, first `Object.keys(taps)[0]`. Tapping a label
     * leads to the next one. A busy screen makes `uiautomator dump` exit 0 without writing its file.
     */
    function device(taps: Record<string, string>, onResume = ':') {
      writeFileSync(join(dir, 'screen'), Object.keys(taps)[0]!);
      const next = Object.entries(taps).map(([label, to]) => `'${label}') next='${to}' ;;`);
      fake(
        'adb',
        `file="$DIR/$(basename "\${!#}")"
case "$*" in
  'shell getprop'*) echo 1 ;;
  'shell pidof'*) echo 42 ;;
  'shell dumpsys window') echo 'mCurrentFocus=com.modernmahjong.app' ;;
  'shell dumpsys power') cat "$DIR/wakefulness" ;;
  'shell rm -f'*) rm -f "$file" ;;
  'shell uiautomator dump'*)
    if [ -e "$DIR/busy" ]; then echo 'ERROR: could not get idle state.' >&2
    else echo "<node text=\\"$(cat "$DIR/screen")\\" content-desc=\\"$(cat "$DIR/screen")\\" bounds=\\"[0,0][90,90]\\"/>" > "$file"; fi ;;
  'shell screencap'*) echo png > "$file" ;;
  'pull '*) cp "$DIR/\${2##*/}" "$3" ;;
  'shell input tap'*)
    case "$(cat "$DIR/screen")" in ${next.join(' ')} esac
    echo "$next" > "$DIR/screen" ;;
  'shell am start'*) ${onResume} ;;
esac`,
      );
    }

    describe('android-lifecycle-smoke.sh', () => {
      /** Plays from the lobby into a match, then shows `resumed` after a trip to the background. */
      function smoke(resumed: { screen: string; busy: boolean }) {
        device(
          { 'Play vs bots': 'Start match', 'Start match': 'Open menu' },
          `echo '${resumed.screen}' > "$DIR/screen"; ${resumed.busy ? 'touch "$DIR/busy"' : ':'}`,
        );
        return run(script('android-lifecycle-smoke.sh'));
      }

      test('passes when the match is still there', () => {
        const { status, stdout } = smoke({ screen: 'Open menu', busy: false });
        expect(stdout).toContain('Lifecycle smoke OK');
        expect(status).toBe(0);
      });

      test('fails when the app is back in the lobby', () => {
        const { status, stdout } = smoke({ screen: 'Play vs bots', busy: false });
        expect(stdout).toContain('reset back to the main lobby');
        expect(status).toBe(1);
      });

      test('never mistakes the dump from before the background trip for the resumed screen', () => {
        const { status, stdout } = smoke({ screen: 'Play vs bots', busy: true });
        expect(status).toBe(1);
        expect(stdout).toContain('no UI dump: ERROR: could not get idle state.');
        expect(stdout).toContain('did not restore');
        expect(existsSync(join(dir, 'apps/client/lifecycle-smoke/03-resumed.xml'))).toBe(false);
      });
    });

    describe('android-lan-host-smoke.sh', () => {
      /** Hosts from a phone lobby. The guest runs `guest`, and then exits with its status. */
      function smoke(
        hosting: string,
        guest = 'echo "Still connected"',
        wakefulness = 'Awake',
        saved?: 'lifecycle' | 'personal',
      ) {
        const prompt = 'Leave current match?';
        device({
          'LAN / offline': 'Host LAN match',
          'Host LAN match': saved ? prompt : hosting,
          [prompt]: hosting,
          [hosting]: 'Play vs bots',
        });
        writeFileSync(join(dir, 'wakefulness'), `mWakefulness=${wakefulness}`);
        fake('node', `echo "$*" > "$DIR/guest"; ${guest}`);
        return run(
          // The fake can display one label per screen, so tap each screen's
          // title in place of the button beside it.
          script('android-lan-host-smoke.sh')
            .replace('"Leave" "Leave"', '"Leave" "Lobby"')
            .replace('"Leave match" "Leave match"', '"Leave match" "Leave current match[?]"'),
          saved === 'lifecycle' ? ['--after-lifecycle'] : [],
        );
      }

      test('leaves the saved lifecycle hand and still requires a working guest connection', () => {
        const { status, stdout } = smoke('Lobby', undefined, undefined, 'lifecycle');
        expect(stdout).toContain("tap 'Leave match'");
        expect(stdout).toContain('LAN host smoke OK');
        expect(status).toBe(0);
      });

      test('does not abandon an existing hand in a standalone smoke run', () => {
        const { status, stdout } = smoke('Lobby', undefined, undefined, 'personal');
        expect(status).toBe(1);
        expect(stdout).toContain('Leave it manually');
        expect(stdout).not.toContain("tap 'Leave match'");
        expect(existsSync(join(dir, 'guest'))).toBe(false);
      });

      test('hosts from the collapsed LAN row and passes when the guest stays', () => {
        const { status, stdout } = smoke('Lobby');
        expect(stdout).toContain('LAN host smoke OK');
        expect(status).toBe(0);
        expect(readFileSync(join(dir, 'guest'), 'utf8')).toMatch(/lan-guest-probe\.mjs 7777 \d+/);
      });

      test('fails when the phone drops its guest', () => {
        const { status, stdout } = smoke('Lobby', 'exit 1');
        expect(stdout).toContain('did not keep its guest');
        expect(status).toBe(1);
      });

      test('fails when the screen of the phone goes off', () => {
        const { status, stdout } = smoke('Lobby', undefined, 'Asleep');
        expect(stdout).toContain('screen went off');
        expect(status).toBe(1);
      });

      test('fails when the guest never hears that the host left', () => {
        const { status, stdout } = smoke('Lobby', 'echo "Still connected"; exit 1');
        expect(stdout).toContain('was not told that the host left');
        expect(status).toBe(1);
      });

      test('says why the phone could not host', () => {
        const { status, stdout } = smoke('No LAN address found — are you on Wi-Fi?');
        expect(stdout).toContain('the device is not on Wi-Fi');
        expect(status).toBe(1);
        expect(existsSync(join(dir, 'guest'))).toBe(false);
      });
    });
  });
});
