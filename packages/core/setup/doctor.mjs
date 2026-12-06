#!/usr/bin/env node
/**
 * MMCAS doctor CLI: verify the official DeepSeek Harness install and the MMCAS
 * plugin wiring without installing, upgrading, or launching anything.
 *
 * Usage:
 *   node pkg/core/setup/doctor.mjs [--json] [--quiet] [--dsh-only]
 *     [--mode team|solo] [package-root]
 *
 * Exit codes: 0 = all required checks pass (warnings allowed), 1 = a required
 * check failed, 2 = invalid arguments. --dsh-only checks only the official DSH
 * installation/version and is used by setup.bat before it configures MMCAS.
 */
import path from 'node:path';
import { applySafeFixes, defaultInstallRoot, runChecks } from './doctor-lib.mjs';

const argv = process.argv.slice(2);
const flags = new Set(argv.filter((value) => value.startsWith('--')));
const positional = [];
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--mode') { i++; continue; }
  if (argv[i].startsWith('--')) continue;
  positional.push(argv[i]);
}
const ROOT = path.resolve(positional[0] || defaultInstallRoot());
const QUIET = flags.has('--quiet');
const JSON_OUT = flags.has('--json');
const DSH_ONLY = flags.has('--dsh-only');
const FIX = flags.has('--fix');
const modeIndex = argv.indexOf('--mode');
const MODE = modeIndex >= 0 ? argv[modeIndex + 1] : undefined;

if (MODE !== undefined && MODE !== 'team' && MODE !== 'solo') {
  console.error('用法: node doctor.mjs [--json] [--quiet] [--dsh-only] [--fix] [--mode team|solo] [package-root]');
  process.exit(2);
}

let fixResult = { fixes: [] };
if (FIX && !DSH_ONLY) {
  fixResult = applySafeFixes({ root: ROOT, ...(MODE ? { mode: MODE } : {}) });
}

const result = await runChecks({ root: ROOT, dshOnly: DSH_ONLY, ...(MODE ? { mode: MODE } : {}) });

if (!QUIET && !JSON_OUT) {
  for (const item of fixResult.fixes || []) process.stdout.write(`[FIX ] ${item.action}: ${item.target}\n`);
  for (const item of result.results) {
    const tag = item.level === 'ok' ? 'OK  ' : item.level === 'warn' ? 'WARN' : 'FAIL';
    process.stdout.write(`[${tag}] ${item.id}: ${item.message}\n`);
    if (item.fix) process.stdout.write(`       fix: ${item.fix}\n`);
  }
}
if (JSON_OUT) {
  process.stdout.write(JSON.stringify({
    root: result.root,
    counts: result.counts,
    results: result.results,
    ...(FIX ? { fixes: fixResult.fixes || [] } : {}),
  }, null, 2) + '\n');
} else if (!QUIET) {
  process.stdout.write(`\nSummary: ${result.counts.ok} ok, ${result.counts.warn} warn, ${result.counts.fail} failed\n`);
}
process.exit(result.counts.fail > 0 ? 1 : 0);
