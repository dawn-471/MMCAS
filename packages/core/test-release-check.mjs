#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectReleaseChecks } from '../../scripts/release-check.mjs';

const ROOT = mkdtempSync(path.join(tmpdir(), 'mmcas-release-check-'));
let pass = 0;
let fail = 0;

function check(name, condition, extra) {
  if (condition) {
    pass++;
    console.log('  PASS  ' + name + (extra ? '  [' + extra + ']' : ''));
  } else {
    fail++;
    console.log('  FAIL  ' + name + (extra ? '  [' + extra + ']' : ''));
  }
}

function makeRelease(name, version = '2.0.0') {
  const root = path.join(ROOT, name);
  const build = path.join(root, 'build', 'MMCAS-universal');
  mkdirSync(build, { recursive: true });
  writeFileSync(path.join(root, 'VERSION'), version + '\n');
  writeFileSync(path.join(root, 'CHANGELOG.md'), `# Changelog\n\n## v${version} — 2026-12-06\n\n- test\n`);
  writeFileSync(path.join(build, 'VERSION'), version + '\n');
  writeFileSync(path.join(build, 'setup.bat'), '@echo off\n');
  const zip = path.join(root, 'build', `MMCAS-${version}-universal.zip`);
  const compress = spawnSync('powershell', ['-NoProfile', '-Command',
    `Compress-Archive -Force -Path '${build}\\*' -DestinationPath '${zip}'`], { encoding: 'utf8' });
  if (compress.status !== 0) throw new Error(compress.stderr);
  const sha = createHash('sha256').update(readFileSync(zip)).digest('hex');
  writeFileSync(`${zip}.sha256`, `${sha}  ${path.basename(zip)}\n`);
  return { root, build, zip };
}

console.log('\n[RC1] 全部通过');
{
  const release = makeRelease('ok');
  const results = collectReleaseChecks({ root: release.root, tag: 'v2.0.0', zip: release.zip, dir: release.build, git: false });
  check('RC1 无 fail', results.every((item) => item.level === 'ok'), JSON.stringify(results.filter((item) => item.level !== 'ok')));
  for (const id of ['version-tag', 'changelog', 'public-package', 'sha256']) {
    check(`RC1 ${id} ok`, results.some((item) => item.id === id && item.level === 'ok'), JSON.stringify(results.find((item) => item.id === id)));
  }
}

console.log('\n[RC2] tag/VERSION 不一致');
{
  const release = makeRelease('bad-tag');
  const results = collectReleaseChecks({ root: release.root, tag: 'v2.0.1', zip: release.zip, dir: release.build, git: false });
  check('RC2 version-tag fail', results.some((item) => item.id === 'version-tag' && item.level === 'fail'));
}

console.log('\n[RC3] 缺 CHANGELOG 条目');
{
  const release = makeRelease('bad-changelog');
  writeFileSync(path.join(release.root, 'CHANGELOG.md'), '# Changelog\n\n## v1.8.1\n');
  const results = collectReleaseChecks({ root: release.root, tag: 'v2.0.0', zip: release.zip, dir: release.build, git: false });
  check('RC3 changelog fail', results.some((item) => item.id === 'changelog' && item.level === 'fail'));
}

console.log('\n[RC4] 包内含 secrets');
{
  const release = makeRelease('bad-package');
  mkdirSync(path.join(release.build, 'pkg', 'secrets', 'coder'), { recursive: true });
  writeFileSync(path.join(release.build, 'pkg', 'secrets', 'coder', 'id_ed25519'), 'secret\n');
  const results = collectReleaseChecks({ root: release.root, tag: 'v2.0.0', zip: release.zip, dir: release.build, git: false });
  check('RC4 public-package fail', results.some((item) => item.id === 'public-package' && item.level === 'fail'));
}

console.log('\n[RC5] sha256 不匹配');
{
  const release = makeRelease('bad-sha');
  writeFileSync(`${release.zip}.sha256`, 'deadbeef  MMCAS-2.0.0-universal.zip\n');
  const results = collectReleaseChecks({ root: release.root, tag: 'v2.0.0', zip: release.zip, dir: release.build, git: false });
  check('RC5 sha256 fail', results.some((item) => item.id === 'sha256' && item.level === 'fail'));
}

rmSync(ROOT, { recursive: true, force: true });
console.log(`\n==== ${pass} passed, ${fail} failed ====`);
if (fail) process.exit(1);
