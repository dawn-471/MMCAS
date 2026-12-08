#!/usr/bin/env node
/**
 * Verify downloaded vendor binaries against the audited SHA-256 manifest.
 *
 * Usage: node scripts/verify-vendor.mjs [--root <dir>] [--json]
 *
 * The manifest is intentionally tracked in git. When upstream changes, update
 * the manifest in the same commit that updates scripts/download-vendor.sh.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');

export function verifyVendor(root = ROOT, manifestFile = path.join(HERE, 'vendor-checksums.json')) {
  const base = path.resolve(root);
  let manifest = {};
  try {
    manifest = JSON.parse(readFileSync(manifestFile, 'utf8'));
  } catch (error) {
    return { ok: false, root: base, violations: [{ file: manifestFile, message: `无法读取校验清单: ${error.message}` }] };
  }
  const violations = [];
  const checked = [];
  for (const [relative, expected] of Object.entries(manifest)) {
    const file = path.join(base, 'vendor', relative);
    if (!existsSync(file)) {
      // Optional native helpers are allowed to be absent; core assets are not.
      const optional = relative.startsWith('sqlite-vec/') || relative.startsWith('node-pty/');
      if (!optional) violations.push({ file: `vendor/${relative}`, message: '缺少必需文件' });
      continue;
    }
    if (!statSync(file).isFile()) {
      violations.push({ file: `vendor/${relative}`, message: '不是普通文件' });
      continue;
    }
    const actual = createHash('sha256').update(readFileSync(file)).digest('hex');
    if (actual !== String(expected).toLowerCase()) {
      violations.push({ file: `vendor/${relative}`, message: `SHA-256 不匹配（期望 ${expected}，实际 ${actual}）` });
    } else {
      checked.push(`vendor/${relative}`);
    }
  }
  return { ok: violations.length === 0, root: base, checked, violations };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = process.argv.slice(2);
  const rootIndex = args.indexOf('--root');
  const root = rootIndex >= 0 ? path.resolve(args[rootIndex + 1]) : ROOT;
  const result = verifyVendor(root);
  if (args.includes('--json')) {
    process.stdout.write(JSON.stringify(result, null, 2) + '\n');
  } else if (result.ok) {
    console.log(`[verify-vendor] OK ${result.root}（${result.checked.length} 个文件）`);
  } else {
    console.error(`[verify-vendor] FAIL ${result.root}`);
    for (const item of result.violations) console.error(`  - ${item.file}: ${item.message}`);
  }
  process.exit(result.ok ? 0 : 1);
}
