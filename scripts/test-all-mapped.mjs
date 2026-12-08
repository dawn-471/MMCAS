#!/usr/bin/env node
/**
 * Run the full MMCAS suite on Windows with a temp copy whose fixed 59xxx test
 * ports are remapped to 47xxx. Needed when WinNAT/Hyper-V reserve 58985-59184.
 *
 * Usage: node scripts/test-all-mapped.mjs [--keep]
 */
import { cpSync, existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';

const ROOT = process.cwd();
const args = process.argv.slice(2);
const keep = args.includes('--keep');
const forwarded = args.filter((value) => value !== '--keep');
const temp = mkdtempSync(path.join(os.tmpdir(), 'mmcas-test-mapped-'));
const SKIP_TOP = new Set(['.git', '.hermes', 'node_modules', 'build', 'logs', 'workspace', 'feedback', 'config', 'secrets', 'master-key', 'remote-keys']);

// Never copy runtime credentials, local state or install artifacts into the
// test copy (it may be kept with --keep, and tests must not read live keys).
const PRIVATE_NAME_RE = /^(?:\.env(?:\..*)?|id_(?:ed25519|rsa|ecdsa|dsa)(?:\.pub)?|authkey.*\.txt|apikey.*\.txt|provider\.key|providers\.yaml|remote-key(?:\.pub)?|a2a-tokens?\.(?:json|txt)|a2a-state\.json|devices\.json|experts-state\.json|guide\.json|reviewer\.json|memory-embed\.json|invite-code.*\.txt|mmcas-invite-.*\.json|invite-.*\.json|sync\.config\.json|codex-bridge\.json|install-plan\.json|workspace-repo\.txt|.*\.(?:pem|key|p12|pfx|bundle|log|zip|7z|msi|exe))$/i;
function keepEntry(source) {
  const name = path.basename(source);
  if (name === '.git' || name === 'node_modules' || name === 'logs' || name === 'workspace' || name === 'feedback' || name === '.hermes') return false;
  if (name === 'secrets' && !/[\\/]packages[\\/]core[\\/]secrets$/i.test(source)) return false;
  if (name === 'remote-keys' || name === 'master-key') return false;
  return !PRIVATE_NAME_RE.test(name);
}

for (const entry of readdirSync(ROOT, { withFileTypes: true })) {
  if (SKIP_TOP.has(entry.name) || entry.name === 'vendor') continue;
  const source = path.join(ROOT, entry.name);
  if (!keepEntry(source)) continue;
  const target = path.join(temp, entry.name);
  if (entry.isDirectory()) cpSync(source, target, { recursive: true, filter: keepEntry });
  else cpSync(source, target);
}

mkdirSync(path.join(temp, 'vendor'), { recursive: true });
if (existsSync(path.join(ROOT, 'vendor'))) {
  for (const entry of readdirSync(path.join(ROOT, 'vendor'), { withFileTypes: true })) {
    const source = path.join(ROOT, 'vendor', entry.name);
    const target = path.join(temp, 'vendor', entry.name);
    if (entry.name === 'node-pty' || entry.name === 'sqlite-vec') {
      cpSync(source, target, { recursive: true });
      continue;
    }
    try { linkSync(source, target); } catch { cpSync(source, target); }
  }
}

let mapped = 0;
function mapDir(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) { mapDir(file); continue; }
    // Only rewrite test-owned files; production code can contain unrelated 59xxx numbers.
    if (!/^test-.*\.(mjs|js|ps1)$/i.test(entry.name)) continue;
    const text = readFileSync(file, 'utf8');
    const next = text.replace(/\b59(\d{3})\b/g, (_, rest) => { mapped++; return `47${rest}`; });
    if (next !== text) writeFileSync(file, next);
  }
}
mapDir(path.join(temp, 'packages'));
console.log(`MMCAS mapped test copy: ${temp}（端口替换 ${mapped} 处）`);

const result = spawnSync(process.execPath, [path.join(temp, 'scripts', 'test-all.mjs'), ...forwarded], {
  cwd: temp,
  stdio: 'inherit',
  env: { ...process.env, MMCAS_TEST_MAPPED: '1' },
});
if (!keep) rmSync(temp, { recursive: true, force: true });
process.exit(result.status === null ? 1 : result.status);
