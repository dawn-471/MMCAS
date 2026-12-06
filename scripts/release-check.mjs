#!/usr/bin/env node
/**
 * Release preflight: version/tag, changelog, public package, sha256.
 *
 * Usage:
 *   node scripts/release-check.mjs --tag v2.0.0 [--zip build/MMCAS-2.0.0-universal.zip]
 *     [--dir build/MMCAS-universal] [--root .] [--no-git]
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyPublicPackage } from './verify-public-package.mjs';

function arg(args, name, fallback = null) {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : fallback;
}

function extractZip(zip) {
  const temp = mkdtempSync(path.join(process.env.TEMP || process.env.TMP || '.', 'mmcas-release-'));
  const result = spawnSync('powershell', ['-NoProfile', '-Command',
    `Expand-Archive -Force -LiteralPath '${zip.replace(/'/g, "''")}' -DestinationPath '${temp.replace(/'/g, "''")}'`], { encoding: 'utf8' });
  if (result.status !== 0) {
    rmSync(temp, { recursive: true, force: true });
    throw new Error(`解压失败: ${result.stderr || result.stdout || result.status}`);
  }
  return temp;
}

export function collectReleaseChecks({ root = process.cwd(), tag = '', zip = '', dir = '', git = true } = {}) {
  const results = [];
  const add = (level, id, message) => results.push({ id, level, message });
  const base = path.resolve(root);
  let version = '';
  try { version = readFileSync(path.join(base, 'VERSION'), 'utf8').trim(); } catch {}

  if (!git) {
    add('ok', 'worktree', 'skipped (--no-git)');
  } else {
    const status = spawnSync('git', ['status', '--porcelain'], { cwd: base, encoding: 'utf8' });
    if (status.status !== 0) add('fail', 'worktree', `git status failed: ${status.stderr || status.error?.message || status.status}`);
    else if (String(status.stdout || '').trim()) add('fail', 'worktree', `working tree is dirty:\n${String(status.stdout).trim().split(/\r?\n/).slice(0, 10).join('\n')}`);
    else add('ok', 'worktree', 'clean');
  }

  const expected = String(tag || '').replace(/^v/, '');
  if (!version) add('fail', 'version-tag', 'VERSION file missing or empty');
  else if (!expected) add('fail', 'version-tag', 'no --tag provided');
  else if (expected !== version) add('fail', 'version-tag', `tag ${tag} != VERSION ${version}`);
  else add('ok', 'version-tag', `${tag} == ${version}`);

  let changelog = '';
  try { changelog = readFileSync(path.join(base, 'CHANGELOG.md'), 'utf8'); } catch {}
  const changelogRe = new RegExp(`^##\\s+v?${String(version || expected).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'm');
  if (!version && !expected) add('fail', 'changelog', 'cannot determine version');
  else if (!changelogRe.test(changelog)) add('fail', 'changelog', `CHANGELOG.md has no "## v${version || expected}" section`);
  else add('ok', 'changelog', `CHANGELOG.md has v${version || expected}`);

  let verifyDir = dir ? path.resolve(dir) : '';
  let extracted = '';
  let manifest = null;
  try {
    if (!verifyDir && zip && existsSync(zip)) {
      extracted = extractZip(path.resolve(zip));
      verifyDir = extracted;
    }
    if (!verifyDir || !existsSync(verifyDir)) {
      add('fail', 'public-package', 'no --dir and no --zip to verify');
    } else {
      const verification = verifyPublicPackage(verifyDir);
      if (verification.ok) add('ok', 'public-package', `verified ${verifyDir}`);
      else add('fail', 'public-package', verification.violations.map((item) => `${item.file}: ${item.message}`).join('; '));
      try { manifest = JSON.parse(readFileSync(path.join(verifyDir, 'build-manifest.json'), 'utf8')); } catch {}
    }
  } catch (error) {
    add('fail', 'public-package', String(error.message || error));
  } finally {
    if (extracted) rmSync(extracted, { recursive: true, force: true });
  }

  if (git) {
    let expectedCommit = '';
    const target = tag || 'HEAD';
    const revision = tag ? `${tag}^{commit}` : 'HEAD';
    const commit = spawnSync('git', ['rev-parse', '--short', revision], { cwd: base, encoding: 'utf8' });
    if (commit.status === 0) expectedCommit = String(commit.stdout || '').trim();
    if (!manifest) add('fail', 'manifest-commit', 'build-manifest.json missing');
    else if (!expectedCommit) add('fail', 'manifest-commit', `cannot resolve commit for ${target}`);
    else if (manifest.commit !== expectedCommit) add('fail', 'manifest-commit', `manifest commit ${manifest.commit} != ${target} (${expectedCommit})`);
    else add('ok', 'manifest-commit', `${manifest.commit} == ${target}`);
  }

  if (!zip) {
    add('fail', 'sha256', 'no --zip provided');
  } else {
    const zipPath = path.resolve(zip);
    const shaFile = `${zipPath}.sha256`;
    if (!existsSync(zipPath)) add('fail', 'sha256', `zip missing: ${zipPath}`);
    else if (!existsSync(shaFile)) add('fail', 'sha256', `sha256 file missing: ${shaFile}`);
    else {
      const expectedSha = String(readFileSync(shaFile, 'utf8')).trim().split(/\s+/)[0].toLowerCase();
      const actualSha = createHash('sha256').update(readFileSync(zipPath)).digest('hex');
      if (expectedSha !== actualSha) add('fail', 'sha256', `sha256 mismatch: expected ${expectedSha}, actual ${actualSha}`);
      else add('ok', 'sha256', actualSha);
    }
  }
  return results;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = process.argv.slice(2);
  if (args.includes('--help')) {
    console.log('用法: node scripts/release-check.mjs --tag v2.0.0 [--zip <zip>] [--dir <build-dir>] [--root .] [--no-git]');
    process.exit(0);
  }
  const results = collectReleaseChecks({
    root: arg(args, 'root', process.cwd()),
    tag: arg(args, 'tag', ''),
    zip: arg(args, 'zip', ''),
    dir: arg(args, 'dir', ''),
    git: !args.includes('--no-git'),
  });
  for (const item of results) console.log(`[${item.level === 'ok' ? 'OK' : 'FAIL'}] ${item.id}: ${item.message}`);
  const failed = results.filter((item) => item.level === 'fail');
  console.log(`\n${results.length - failed.length} OK, ${failed.length} FAIL`);
  process.exit(failed.length ? 1 : 0);
}
