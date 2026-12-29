import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const RUN_BOUNDED = path.join(REPO_ROOT, 'scripts/run-bounded.mjs');

describe('scripts/run-bounded.mjs — CPU & RSS enforcement', () => {
  const tempDirs = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) rmSync(dir, { recursive: true, force: true });
    }
  });

  function makeTempDir() {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'run-bounded-test-'));
    tempDirs.push(dir);
    return dir;
  }

  function runBounded(args) {
    return spawnSync(process.execPath, [RUN_BOUNDED, ...args], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      timeout: 15_000,
    });
  }

  it('rejects more than 2 logical CPUs', () => {
    for (const bad of ['0,1,2', '0-2', '0-3']) {
      const res = runBounded(['--cpus', bad, '--', process.execPath, '-e', 'process.exit(0)']);
      expect(res.status, `--cpus ${bad}`).not.toBe(0);
    }
  });

  it('terminates a process tree that exceeds --max-rss-mb and records budgetExceeded', () => {
    const dir = makeTempDir();
    const telPath = path.join(dir, 'tel.json');
    const res = runBounded([
      '--cpus',
      '0,1',
      '--max-rss-mb',
      '64',
      '--sample-ms',
      '50',
      '--telemetry',
      telPath,
      '--',
      process.execPath,
      '-e',
      'const b = Buffer.alloc(128 * 1024 * 1024, 1); setTimeout(() => console.log(b[0]), 5000);',
    ]);
    expect(res.status).not.toBe(0);
    const telemetry = JSON.parse(readFileSync(telPath, 'utf8'));
    expect(telemetry.budgetExceeded).toBe(true);
    expect(telemetry.peakRssMb).toBeGreaterThan(64);
  });

  it('escalates to SIGKILL and waits to terminate detached SIGTERM-ignoring grandchildren exceeding RSS budget', () => {
    const dir = makeTempDir();
    const telPath = path.join(dir, 'tel-detached.json');
    const pidFile = path.join(dir, 'grandchild.pid');
    const grandchildCode = [
      'process.on("SIGTERM", () => {});',
      `require("node:fs").writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));`,
      'setTimeout(() => {',
      '  const b = Buffer.alloc(128 * 1024 * 1024, 1);',
      '  setTimeout(() => console.log(b[0]), 6000);',
      '}, 150);',
    ].join(' ');
    const childCode = `
      const { spawn } = require('node:child_process');
      const g = spawn(process.execPath, ['-e', ${JSON.stringify(grandchildCode)}], {
        detached: true,
        stdio: 'ignore',
      });
      g.unref();
      setTimeout(() => process.exit(0), 4000);
    `;

    let gcPid = null;
    try {
      const res = runBounded([
        '--cpus',
        '0,1',
        '--max-rss-mb',
        '150',
        '--sample-ms',
        '50',
        '--telemetry',
        telPath,
        '--',
        process.execPath,
        '-e',
        childCode,
      ]);
      expect(res.status).not.toBe(0);
      const telemetry = JSON.parse(readFileSync(telPath, 'utf8'));
      expect(telemetry.budgetExceeded).toBe(true);
      expect(existsSync(pidFile)).toBe(true);
      gcPid = Number(readFileSync(pidFile, 'utf8').trim());

      let stillAlive = false;
      try {
        process.kill(gcPid, 0);
        stillAlive = true;
      } catch {
        stillAlive = false;
      }
      expect(stillAlive).toBe(false);
    } finally {
      if (gcPid !== null && Number.isInteger(gcPid)) {
        try {
          process.kill(gcPid, 'SIGKILL');
        } catch {
          // already terminated
        }
      }
    }
  });

  it.runIf(process.platform === 'linux')(
    'counts every thread, but the memory they share only once',
    () => {
      const dir = makeTempDir();
      const telPath = path.join(dir, 'tel-threads.json');
      const rssPath = path.join(dir, 'max-rss-kb');
      const code = `setTimeout(() => {
        require('node:fs').writeFileSync(
          ${JSON.stringify(rssPath)},
          String(process.resourceUsage().maxRSS),
        );
      }, 600);`;
      const res = runBounded([
        '--cpus',
        '0,1',
        '--sample-ms',
        '50',
        '--telemetry',
        telPath,
        '--',
        process.execPath,
        '-e',
        code,
      ]);
      expect(res.status, res.stderr).toBe(0);
      const telemetry = JSON.parse(readFileSync(telPath, 'utf8'));
      expect(telemetry.budgetExceeded).toBe(false);
      expect(telemetry.affinityViolation).toBeNull();
      expect(telemetry.sampleCount).toBeGreaterThan(1);
      expect(telemetry.peakProcs).toBe(1);
      // Node always has a few threads of its own.
      expect(telemetry.peakThreads).toBeGreaterThan(2);
      const maxRssMb = Number(readFileSync(rssPath, 'utf8')) / 1024;
      expect(telemetry.peakRssMb).toBeLessThan(maxRssMb * 1.5);
    },
  );

  it.runIf(process.platform === 'linux' && os.cpus().length >= 2)(
    'stops a process whose worker thread alone leaves the allowed CPUs',
    () => {
      const dir = makeTempDir();
      const telPath = path.join(dir, 'tel-affinity.json');
      const idsPath = path.join(dir, 'ids.json');
      // The ids go out first: the runner may stop the process right after the move.
      const workerCode = `
        const { spawnSync } = require('node:child_process');
        const { readlinkSync, writeFileSync } = require('node:fs');
        const tid = Number(readlinkSync('/proc/thread-self').split('/').pop());
        writeFileSync(${JSON.stringify(idsPath)}, JSON.stringify({ pid: process.pid, tid }));
        const moved = spawnSync('taskset', ['-pc', '1', String(tid)]);
        if (moved.status !== 0) throw new Error('taskset: ' + moved.stderr);
        setTimeout(() => {}, 5000);
      `;
      const code = `
        const { Worker } = require('node:worker_threads');
        new Worker(${JSON.stringify(workerCode)}, { eval: true });
      `;
      // The runner starts on CPU 0 itself, so that nothing else is ever seen elsewhere.
      const res = spawnSync(
        'taskset',
        [
          '-c',
          '0',
          process.execPath,
          RUN_BOUNDED,
          '--cpus',
          '0',
          '--sample-ms',
          '50',
          '--telemetry',
          telPath,
          '--',
          process.execPath,
          '-e',
          code,
        ],
        { cwd: REPO_ROOT, encoding: 'utf8', timeout: 15_000 },
      );
      expect(res.status, res.stderr).not.toBe(0);
      const { pid, tid } = JSON.parse(readFileSync(idsPath, 'utf8'));
      expect(tid).not.toBe(pid);
      expect(res.stderr).toContain(`TID ${tid} of PID ${pid} Cpus_allowed_list="1"`);
      const telemetry = JSON.parse(readFileSync(telPath, 'utf8'));
      expect(telemetry.budgetExceeded).toBe(true);
      expect(telemetry.affinityViolation).toEqual({ pid, tid, cpusAllowedList: '1' });
      expect(telemetry.cpuMasksObserved).toEqual(['0', '1']);
    },
  );
});
