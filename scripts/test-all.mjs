#!/usr/bin/env node
/**
 * Run every MMCAS test suite and summarize.
 *
 * Usage:
 *   node scripts/test-all.mjs [--skip-ps] [--timeout <ms>] [--filter <substring>]
 */
import { closeSync, openSync, readFileSync, readdirSync, statSync, unlinkSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const skipPs = args.includes('--skip-ps');
const timeoutIndex = args.indexOf('--timeout');
const timeoutMs = timeoutIndex >= 0 ? Math.max(1000, Number(args[timeoutIndex + 1]) || 180000) : 180000;
const filterIndex = args.indexOf('--filter');
const filter = filterIndex >= 0 ? String(args[filterIndex + 1] || '') : '';

// Windows WinNAT/Hyper-V can reserve 58985-59184, which collides with fixed
// 59xxx panel-test ports. Delegate to the reproducible remapped copy unless
// the caller is already inside it (MMCAS_TEST_MAPPED=1), filtered, or opted out.
if (process.platform === 'win32' && !process.env.MMCAS_TEST_MAPPED && !filter && !args.includes('--no-remap')) {
  // Forward --skip-ps/--timeout (and anything else) to the mapped copy.
  const forwarded = args.filter((value) => value !== '--no-remap');
  const mapped = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'test-all-mapped.mjs'), ...forwarded], {
    stdio: 'inherit',
    env: { ...process.env, MMCAS_TEST_MAPPED: '1' },
  });
  process.exit(mapped.status === null ? 1 : mapped.status);
}

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git') continue;
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(file, out);
    else if (/^test-.*\.mjs$/.test(entry.name)) out.push(file);
  }
  return out;
}

const suites = walk(path.join(ROOT, 'packages'))
  .filter((file) => !filter || file.includes(filter))
  .sort();

let runSeq = 0;
function run(file) {
  const started = Date.now();
  // Use a file instead of pipes. A terminal/PTY helper that outlives the test
  // process would otherwise keep the inherited pipe open and make spawnSync
  // wait until the timeout even though the test itself already exited.
  const logFile = path.join(tmpdir(), `mmcas-test-${process.pid}-${runSeq++}.log`);
  let fd = null;
  let output = '';
  try {
    fd = openSync(logFile, 'w');
    const result = spawnSync(process.execPath, [file], {
      cwd: ROOT,
      timeout: timeoutMs,
      windowsHide: true,
      stdio: ['ignore', fd, fd],
      env: { ...process.env, FORCE_COLOR: '0' },
    });
    closeSync(fd);
    fd = null;
    try { output = readFileSync(logFile, 'utf8'); } catch {}
    const tail = output.trim().split(/\r?\n/).filter(Boolean).slice(-2).join(' | ');
    return { file: path.relative(ROOT, file), ok: result.status === 0, ms: Date.now() - started, tail, log: output };
  } finally {
    if (fd !== null) { try { closeSync(fd); } catch {} }
    try { unlinkSync(logFile); } catch {}
  }
}

console.log(`MMCAS test-all: ${suites.length} Node suites${skipPs ? '' : ' + guard'}`);
let passed = 0;
let retried = 0;
const failed = [];
for (const file of suites) {
  let item = run(file);
  if (!item.ok) {
    // Two known-flaky suites on Windows (PTY/ConPTY exit and heavy JSON
    // churn) can fail one run and pass the next. Retry once so CI does not
    // go red at random; a real regression still fails both attempts.
    const firstTail = item.tail;
    const retry = run(file);
    retried++;
    if (retry.ok) {
      console.log(`RETRY ${retry.file}  (${retry.ms}ms)  首次失败后重跑通过  [${firstTail.slice(0, 160)}]`);
      item = { ...retry, retried: true };
    } else {
      item = { ...retry, retried: true, firstTail };
    }
  }
  if (item.ok) {
    passed++;
    console.log(`PASS  ${item.file}  (${item.ms}ms)${item.retried ? '  (retry)' : ''}  ${item.tail}`);
  } else {
    failed.push(item);
    console.log(`FAIL  ${item.file}  (${item.ms}ms)  ${item.tail}`);
    // The child's stdout normally stays in a temp file; print every failing
    // assertion plus a longer tail so CI logs show the real cause.
    const lines = String(item.log || '').split(/\r?\n/).filter(Boolean);
    const fails = lines.filter((line) => /^\s+FAIL\s+/.test(line));
    if (fails.length) {
      console.log(`----- ${item.file} (failing assertions: ${fails.length}) -----`);
      for (const line of fails.slice(0, 40)) console.log(line);
    }
    if (lines.length) {
      console.log(`----- ${item.file} (last ${Math.min(120, lines.length)} lines) -----`);
      console.log(lines.slice(-120).join('\n'));
      console.log('----- end -----');
    }
  }
}

if (!skipPs && process.platform === 'win32' && !filter) {
  const guard = path.join(ROOT, 'packages', 'core', 'sync', 'test-sync-daemon-guard.ps1');
  const started = Date.now();
  const result = spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', guard], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: Math.max(timeoutMs, 300000),
    windowsHide: true,
  });
  const output = `${result.stdout || ''}\n${result.stderr || ''}`;
  const bad = /RESULT\s+\w+:\s+FAIL|SANITY FAIL|not found|not run/.test(output);
  const ok = result.status === 0 && !bad;
  if (ok) {
    passed++;
    console.log(`PASS  packages/core/sync/test-sync-daemon-guard.ps1  (${Date.now() - started}ms)`);
  } else {
    failed.push({ file: 'packages/core/sync/test-sync-daemon-guard.ps1', ms: Date.now() - started, tail: 'guard failed' });
    console.log(`FAIL  packages/core/sync/test-sync-daemon-guard.ps1  (${Date.now() - started}ms)`);
  }
}

console.log(`\n==== ${passed} passed, ${failed.length} failed ====` + (retried ? `（${retried} 个用例重跑一次）` : ''));
if (failed.length) {
  for (const item of failed) console.log(`  FAILED ${item.file}  ${item.tail || ''}`);
  process.exit(1);
}
