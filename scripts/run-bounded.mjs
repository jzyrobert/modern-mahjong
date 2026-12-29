#!/usr/bin/env node
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const MAX_ALLOWED_CPUS = 2;
const DEFAULT_CPUS = '0,1';
const DEFAULT_MAX_RSS_MB = 3072;
const DEFAULT_SAMPLE_MS = 100;
const DEFAULT_NODE_HEAP_MB = 1536;
const SIGKILL_GRACE_MS = 500;

function printUsage() {
  console.log(`Usage: run-bounded.mjs [options] [--] <command> [args...]

Options:
  --cpus <list>         Logical CPU list (max 2 CPUs, default: ${DEFAULT_CPUS})
  --max-rss-mb <mb>     Maximum process-tree RSS in MiB (default: ${DEFAULT_MAX_RSS_MB})
  --sample-ms <ms>      /proc sampling interval in ms (default: ${DEFAULT_SAMPLE_MS})
  --telemetry <path>    Output path for JSON telemetry report
  -h, --help            Show this help message
`);
}

function parseCpuList(spec) {
  const cpus = new Set();
  const trimmed = spec.trim();
  if (!trimmed) throw new Error(`Invalid CPU list: "${spec}"`);
  for (const part of trimmed.split(',')) {
    const token = part.trim();
    if (!token) throw new Error(`Invalid CPU list token in "${spec}"`);
    const rangeMatch = /^(\d+)-(\d+)$/.exec(token);
    if (rangeMatch) {
      const start = Number(rangeMatch[1]);
      const end = Number(rangeMatch[2]);
      if (!Number.isInteger(start) || !Number.isInteger(end) || start > end) {
        throw new Error(`Invalid CPU range "${token}" in "${spec}"`);
      }
      for (let cpu = start; cpu <= end; cpu++) {
        cpus.add(cpu);
      }
      continue;
    }
    if (!/^\d+$/.test(token)) {
      throw new Error(`Invalid CPU id "${token}" in "${spec}"`);
    }
    cpus.add(Number(token));
  }
  return cpus;
}

function parseArgs(argv) {
  let cpus = DEFAULT_CPUS;
  let maxRssMbLimit = DEFAULT_MAX_RSS_MB;
  let sampleMs = DEFAULT_SAMPLE_MS;
  let telemetryPath =
    process.env.BOUNDED_TELEMETRY_PATH ?? process.env.RUN_BOUNDED_TELEMETRY ?? null;
  let cmdIndex = -1;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--') {
      cmdIndex = i + 1;
      break;
    }
    if (arg === '-h' || arg === '--help') {
      printUsage();
      process.exit(0);
    }
    if (arg === '--cpus') {
      const val = argv[++i];
      if (!val) throw new Error('--cpus requires a value');
      cpus = val;
      continue;
    }
    if (arg.startsWith('--cpus=')) {
      cpus = arg.slice('--cpus='.length);
      continue;
    }
    if (arg === '--max-rss-mb') {
      const val = Number(argv[++i]);
      if (!Number.isFinite(val) || val <= 0) {
        throw new Error('--max-rss-mb must be a positive number');
      }
      maxRssMbLimit = val;
      continue;
    }
    if (arg.startsWith('--max-rss-mb=')) {
      const val = Number(arg.slice('--max-rss-mb='.length));
      if (!Number.isFinite(val) || val <= 0) {
        throw new Error('--max-rss-mb must be a positive number');
      }
      maxRssMbLimit = val;
      continue;
    }
    if (arg === '--sample-ms') {
      const val = Number(argv[++i]);
      if (!Number.isFinite(val) || val < 20 || val > 5000) {
        throw new Error('--sample-ms must be between 20 and 5000');
      }
      sampleMs = Math.round(val);
      continue;
    }
    if (arg.startsWith('--sample-ms=')) {
      const val = Number(arg.slice('--sample-ms='.length));
      if (!Number.isFinite(val) || val < 20 || val > 5000) {
        throw new Error('--sample-ms must be between 20 and 5000');
      }
      sampleMs = Math.round(val);
      continue;
    }
    if (arg === '--telemetry') {
      const val = argv[++i];
      if (!val) throw new Error('--telemetry requires a path');
      telemetryPath = val;
      continue;
    }
    if (arg.startsWith('--telemetry=')) {
      telemetryPath = arg.slice('--telemetry='.length);
      if (!telemetryPath) throw new Error('--telemetry requires a path');
      continue;
    }
    if (arg.startsWith('-')) {
      throw new Error(`Unknown option: ${arg}`);
    }
    cmdIndex = i;
    break;
  }

  if (cmdIndex < 0 || cmdIndex >= argv.length) {
    throw new Error('No command specified. Pass `-- <command> [args...]`.');
  }

  const allowedCpuSet = parseCpuList(cpus);
  if (allowedCpuSet.size === 0 || allowedCpuSet.size > MAX_ALLOWED_CPUS) {
    throw new Error(
      `--cpus must select between 1 and ${MAX_ALLOWED_CPUS} logical CPUs (got "${cpus}")`,
    );
  }
  const hostCpuCount = os.cpus().length;
  if (hostCpuCount > 0) {
    for (const cpu of allowedCpuSet) {
      if (cpu >= hostCpuCount) {
        throw new Error(
          `CPU ${cpu} out of range for host with ${hostCpuCount} logical CPUs (0-${hostCpuCount - 1})`,
        );
      }
    }
  }

  const normalizedCpus = [...allowedCpuSet].sort((a, b) => a - b).join(',');
  return {
    cpus: normalizedCpus,
    allowedCpuSet,
    maxRssMbLimit,
    sampleMs,
    telemetryPath:
      telemetryPath ?? path.join(os.tmpdir(), `run-bounded-${process.pid}-${Date.now()}.json`),
    commandArgs: argv.slice(cmdIndex),
  };
}

function capNodeOptions(existing) {
  const tokens = (existing ?? '').trim().split(/\s+/).filter(Boolean);
  const out = [];
  let hasCappedHeap = false;

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    const eqMatch = /^--max[-_]old[-_]space[-_]size=(\d+)$/.exec(token);
    if (eqMatch) {
      const currentMb = Number(eqMatch[1]);
      if (Number.isFinite(currentMb) && currentMb > 0 && currentMb <= DEFAULT_NODE_HEAP_MB) {
        out.push(token);
      } else {
        out.push(`--max-old-space-size=${DEFAULT_NODE_HEAP_MB}`);
      }
      hasCappedHeap = true;
      continue;
    }
    if (token === '--max-old-space-size' || token === '--max_old_space_size') {
      const nextVal = Number(tokens[i + 1]);
      if (Number.isFinite(nextVal) && nextVal > 0 && nextVal <= DEFAULT_NODE_HEAP_MB) {
        out.push(token, tokens[i + 1]);
      } else {
        out.push(`--max-old-space-size=${DEFAULT_NODE_HEAP_MB}`);
      }
      if (i + 1 < tokens.length) i++;
      hasCappedHeap = true;
      continue;
    }
    out.push(token);
  }

  if (!hasCappedHeap) {
    out.push(`--max-old-space-size=${DEFAULT_NODE_HEAP_MB}`);
  }
  return out.join(' ');
}

function buildChildEnv() {
  const env = { ...process.env };
  env.NODE_OPTIONS = capNodeOptions(env.NODE_OPTIONS);
  env.PW_WORKERS = '1';
  env.VITEST_MAX_WORKERS = '2';
  env.CHOKIDAR_USEPOLLING = '1';

  const nssCandidates = [];
  if (env.HOME) {
    nssCandidates.push(path.join(env.HOME, '.cache', 'nss-libs', 'lib'));
  }
  nssCandidates.push('/mnt/cache/appdata/paseo/user-home/.cache/nss-libs/lib');

  const existingNss = [];
  const seen = new Set();
  for (const dir of nssCandidates) {
    if (!seen.has(dir) && existsSync(dir)) {
      seen.add(dir);
      existingNss.push(dir);
    }
  }

  if (existingNss.length > 0) {
    const prevEntries = (env.LD_LIBRARY_PATH ?? '').split(':').filter(Boolean);
    const merged = [...existingNss];
    for (const entry of prevEntries) {
      if (!seen.has(entry)) {
        seen.add(entry);
        merged.push(entry);
      }
    }
    env.LD_LIBRARY_PATH = merged.join(':');
  }

  return env;
}

function hasExecutable(name) {
  if (name.includes('/')) return existsSync(name);
  const res = spawnSync('which', [name], { stdio: 'ignore' });
  return res.status === 0;
}

function resolveCommand(commandArgs) {
  const [cmd, ...rest] = commandArgs;
  if (cmd === 'pnpm' && !hasExecutable('pnpm') && hasExecutable('corepack')) {
    return ['corepack', ['pnpm', ...rest]];
  }
  return [cmd, rest];
}

function readProcStat(pid) {
  try {
    const raw = readFileSync(`/proc/${pid}/stat`, 'utf8');
    const rparen = raw.lastIndexOf(')');
    if (rparen === -1) return null;
    const fields = raw
      .slice(rparen + 2)
      .trim()
      .split(/\s+/);
    if (fields.length < 20) return null;
    const state = fields[0];
    const ppid = Number(fields[1]);
    const startTimeTicks = fields[19];
    if (!Number.isInteger(ppid)) return null;
    return { pid, ppid, startTimeTicks, state };
  } catch {
    return null;
  }
}

function readProcStatus(pid) {
  try {
    const raw = readFileSync(`/proc/${pid}/status`, 'utf8');
    const rssMatch = /^VmRSS:\s+(\d+)\s+kB$/m.exec(raw);
    const cpuMatch = /^Cpus_allowed_list:\s*([^\n]+)$/m.exec(raw);
    return {
      rssKb: rssMatch ? Number(rssMatch[1]) : 0,
      cpusAllowedList: cpuMatch ? cpuMatch[1].trim() : null,
    };
  } catch {
    return null;
  }
}

/**
 * CPU masks of a process's threads other than its leader. Each thread has a mask
 * of its own, which a library may set without touching the leader's. A thread that
 * ends while this reads is left out.
 */
function readThreadMasks(pid) {
  let tids;
  try {
    tids = readdirSync(`/proc/${pid}/task`).map(Number);
  } catch {
    return [];
  }
  const masks = [];
  for (const tid of tids) {
    if (tid === pid) continue;
    const status = readProcStatus(`${pid}/task/${tid}`);
    if (status?.cpusAllowedList) {
      masks.push({ pid, tid, cpusAllowedList: status.cpusAllowedList });
    }
  }
  return masks;
}

function collectProcessTree(rootPid, trackedStartTimes, withThreads = false) {
  let entries;
  try {
    entries = readdirSync('/proc');
  } catch {
    return { activePids: new Set(), totalRssKb: 0, cpuStatuses: [], threadCount: 0 };
  }

  const statByPid = new Map();
  const childrenByPpid = new Map();
  for (const entry of entries) {
    if (!/^\d+$/.test(entry)) continue;
    const pid = Number(entry);
    const stat = readProcStat(pid);
    if (!stat) continue;
    statByPid.set(pid, stat);
    let list = childrenByPpid.get(stat.ppid);
    if (!list) {
      list = [];
      childrenByPpid.set(stat.ppid, list);
    }
    list.push(pid);
  }

  const activePids = new Set();
  const queue = [];

  if (statByPid.has(rootPid)) {
    activePids.add(rootPid);
    queue.push(rootPid);
  }
  // Also preserve previously observed detached descendants that may have
  // reparented to PID 1 / a subreaper while keeping the same startTimeTicks.
  for (const [pid, startTimeTicks] of trackedStartTimes.entries()) {
    const stat = statByPid.get(pid);
    if (stat && stat.startTimeTicks === startTimeTicks && !activePids.has(pid)) {
      activePids.add(pid);
      queue.push(pid);
    }
  }

  while (queue.length > 0) {
    const current = queue.shift();
    const children = childrenByPpid.get(current);
    if (!children) continue;
    for (const childPid of children) {
      if (!activePids.has(childPid)) {
        activePids.add(childPid);
        queue.push(childPid);
      }
    }
  }

  trackedStartTimes.clear();
  let totalRssKb = 0;
  const cpuStatuses = [];
  let threadCount = 0;

  for (const pid of activePids) {
    const stat = statByPid.get(pid);
    if (!stat || stat.state === 'Z' || stat.state === 'X') continue;
    trackedStartTimes.set(pid, stat.startTimeTicks);
    const status = readProcStatus(pid);
    if (!status) continue;
    // Threads share their process's memory, so only the leader's figure counts.
    totalRssKb += status.rssKb;
    if (status.cpusAllowedList) {
      cpuStatuses.push({ pid, tid: pid, cpusAllowedList: status.cpusAllowedList });
    }
    if (withThreads) {
      const threads = readThreadMasks(pid);
      threadCount += 1 + threads.length;
      cpuStatuses.push(...threads);
    }
  }

  return { activePids, totalRssKb, cpuStatuses, threadCount };
}

function cpuMaskWithinSet(maskStr, allowedCpuSet) {
  const observed = parseCpuList(maskStr);
  if (observed.size > MAX_ALLOWED_CPUS) return false;
  for (const cpu of observed) {
    if (!allowedCpuSet.has(cpu)) return false;
  }
  return true;
}

function signalPids(pids, signal) {
  for (const pid of pids) {
    try {
      process.kill(pid, signal);
    } catch {
      /* process may have already exited */
    }
  }
}

function writeTelemetry(telemetryPath, payload) {
  try {
    mkdirSync(path.dirname(telemetryPath), { recursive: true });
    writeFileSync(telemetryPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  } catch (err) {
    console.error(`[run-bounded] Failed to write telemetry to ${telemetryPath}:`, err);
  }
}

async function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`[run-bounded] ${err instanceof Error ? err.message : String(err)}`);
    printUsage();
    process.exit(2);
  }

  if (!hasExecutable('taskset')) {
    console.error('[run-bounded] `taskset` is required on PATH to enforce CPU affinity.');
    process.exit(2);
  }

  const env = buildChildEnv();
  const [resolvedCmd, resolvedArgs] = resolveCommand(opts.commandArgs);
  const startedAt = Date.now();
  const trackedStartTimes = new Map();
  const cpuMasksObserved = new Set();

  let peakRssMb = 0;
  let peakProcs = 0;
  let peakThreads = 0;
  let sampleCount = 0;
  let affinityViolation = null;
  let budgetExceeded = false;
  let killing = false;
  let childExited = false;
  let exitCode = 1;
  let cleanupPromise = null;

  const child = spawn('taskset', ['-c', opts.cpus, resolvedCmd, ...resolvedArgs], {
    stdio: 'inherit',
    env,
  });

  function isPidReaped(pid) {
    try {
      process.kill(pid, 0);
      return false;
    } catch {
      return true;
    }
  }

  function collectAliveTrackedAndTree() {
    const { activePids } = collectProcessTree(
      childExited ? -1 : (child.pid ?? -1),
      trackedStartTimes,
    );
    if (!childExited && child.pid) {
      const st = readProcStat(child.pid);
      if (st && st.state !== 'Z' && st.state !== 'X') {
        activePids.add(child.pid);
      }
    }
    return activePids;
  }

  function killDescendantTree(reason) {
    if (cleanupPromise) return cleanupPromise;
    killing = true;
    if (reason) {
      console.error(`[run-bounded] BUDGET EXCEEDED: ${reason}`);
    }

    cleanupPromise = (async () => {
      const initial = collectAliveTrackedAndTree();
      if (initial.size === 0) return;

      const observedDuringCleanup = new Set(initial);

      // Kill children before root so detached workers receive SIGTERM immediately.
      const ordered = [...initial].sort((a, b) => b - a);
      signalPids(ordered, 'SIGTERM');

      const graceDeadline = Date.now() + SIGKILL_GRACE_MS;
      while (Date.now() < graceDeadline) {
        const alive = collectAliveTrackedAndTree();
        for (const pid of alive) observedDuringCleanup.add(pid);
        if (alive.size === 0) break;
        await new Promise((r) => setTimeout(r, 25));
      }

      // Grace period expired: escalate to SIGKILL for all remaining live
      // descendants (including detached SIGTERM-ignoring grandchildren),
      // regardless of whether the direct child has already exited.
      const remaining = collectAliveTrackedAndTree();
      for (const pid of remaining) observedDuringCleanup.add(pid);
      if (remaining.size > 0) {
        signalPids(
          [...remaining].sort((a, b) => b - a),
          'SIGKILL',
        );
      }

      // Wait until every signaled descendant (excluding `child.pid`, which
      // Node reaps via `childClosePromise`) has actually disappeared from
      // the process table so `process.kill(pid, 0)` throws ESRCH.
      const descendants = [...observedDuringCleanup].filter((pid) => pid !== child.pid);
      const reapDeadline = Date.now() + 1000;
      while (Date.now() < reapDeadline) {
        if (descendants.every((pid) => isPidReaped(pid))) break;
        await new Promise((r) => setTimeout(r, 20));
      }
    })();

    return cleanupPromise;
  }

  function sampleTree() {
    if (!child.pid || killing || childExited) return;
    const { activePids, totalRssKb, cpuStatuses, threadCount } = collectProcessTree(
      child.pid,
      trackedStartTimes,
      true,
    );
    if (activePids.size === 0) return;
    sampleCount++;

    const rssMb = Math.round((totalRssKb / 1024) * 100) / 100;
    if (rssMb > peakRssMb) peakRssMb = rssMb;
    if (activePids.size > peakProcs) peakProcs = activePids.size;
    if (threadCount > peakThreads) peakThreads = threadCount;

    for (const { pid, tid, cpusAllowedList } of cpuStatuses) {
      cpuMasksObserved.add(cpusAllowedList);
      let affinityOk = false;
      try {
        affinityOk = cpuMaskWithinSet(cpusAllowedList, opts.allowedCpuSet);
      } catch {
        affinityOk = false;
      }
      if (!affinityOk) {
        budgetExceeded = true;
        affinityViolation = { pid, tid, cpusAllowedList };
        const who = tid === pid ? `PID ${pid}` : `TID ${tid} of PID ${pid}`;
        killDescendantTree(
          `${who} Cpus_allowed_list="${cpusAllowedList}" escapes allowed CPUs "${opts.cpus}"`,
        );
        return;
      }
    }

    if (rssMb > opts.maxRssMbLimit) {
      budgetExceeded = true;
      killDescendantTree(
        `Process tree RSS ${rssMb.toFixed(2)} MiB exceeded limit ${opts.maxRssMbLimit} MiB`,
      );
    }
  }

  const sampler = setInterval(sampleTree, opts.sampleMs);
  sampleTree();

  const onSignal = (sig) => {
    killDescendantTree(`Received ${sig}; terminating bounded process tree`);
  };
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);

  const rawCode = await new Promise((resolve) => {
    child.on('error', (err) => {
      console.error('[run-bounded] Failed to spawn command:', err);
      resolve(1);
    });
    child.on('close', (code, signal) => {
      childExited = true;
      if (typeof code === 'number') {
        resolve(code);
      } else if (signal) {
        resolve(128 + (os.constants.signals[signal] ?? 15));
      } else {
        resolve(1);
      }
    });
  });

  clearInterval(sampler);
  if (cleanupPromise) {
    await cleanupPromise;
  }
  process.off('SIGINT', onSignal);
  process.off('SIGTERM', onSignal);

  exitCode = budgetExceeded ? (rawCode === 0 ? 1 : rawCode) : rawCode;
  const telemetry = {
    command: opts.commandArgs.join(' '),
    cpus: opts.cpus,
    maxRssMbLimit: opts.maxRssMbLimit,
    peakRssMb,
    peakProcs,
    peakThreads,
    sampleCount,
    wallMs: Date.now() - startedAt,
    cpuMasksObserved: [...cpuMasksObserved].sort(),
    affinityViolation,
    exitCode,
    budgetExceeded,
  };

  writeTelemetry(opts.telemetryPath, telemetry);
  process.exit(exitCode);
}

main();
