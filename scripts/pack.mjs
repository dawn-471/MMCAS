#!/usr/bin/env node
/**
 * MMCAS public universal package builder (v2.0).
 *
 * Usage: node scripts/pack.mjs [--out <dir>] [--no-zip]
 *
 * Produces <out>/MMCAS-universal (default build/MMCAS-universal) with zero
 * credentials. Old role-custom packages (--role / --edition team) are rejected.
 */
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { verifyPublicPackage } from './verify-public-package.mjs';

const ROOT = process.cwd();
const args = process.argv.slice(2);
function arg(name, fallback = null) {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : fallback;
}
if (args.includes('--role') || args.includes('--edition') || args.includes('--with-secrets')) {
  console.error('旧角色定制包已移除：v2.0 只发布 MMCAS-<version>-universal.zip（零凭据）。');
  process.exit(2);
}
if (args.includes('--help')) {
  console.log('用法: node scripts/pack.mjs [--out <dir>] [--no-zip]');
  process.exit(0);
}

const OUT = path.resolve(arg('out', path.join(ROOT, 'build')));
const BUILD = path.join(OUT, 'MMCAS-universal');
const PKG = path.join(BUILD, 'pkg');
const NO_ZIP = args.includes('--no-zip');
const version = (() => {
  try { return readFileSync(path.join(ROOT, 'VERSION'), 'utf8').trim() || '2.0.0'; } catch { return '2.0.0'; }
})();

rmSync(BUILD, { recursive: true, force: true });
mkdirSync(path.join(PKG, 'core'), { recursive: true });
mkdirSync(path.join(BUILD, 'config'), { recursive: true });

for (const file of ['node.zip', 'portablegit.exe', 'tailscale.msi', 'uv.zip', 'openssh.zip']) {
  if (!existsSync(path.join(ROOT, 'vendor', file))) {
    console.error(`缺少 vendor/${file}，先运行 bash scripts/download-vendor.sh`);
    process.exit(2);
  }
  cpSync(path.join(ROOT, 'vendor', file), path.join(PKG, file));
}

function copy(rel, destRel = rel) {
  const source = path.join(ROOT, rel);
  if (!existsSync(source)) return false;
  const target = path.join(PKG, destRel);
  mkdirSync(path.dirname(target), { recursive: true });
  cpSync(source, target, { recursive: true });
  return true;
}

// core modules
const coreFiles = [
  'mmcas.mjs', 'sync/sync-daemon.mjs', 'write-config.mjs', 'write-role-presets.mjs', 'switch-role.mjs',
  'profile-patch.mjs', 'standard-preset-021.yml', 'register-workspace.mjs', 'switch-provider.mjs',
  'panel/panel.mjs', 'taskcard/taskcard.mjs', 'taskcard/stage.mjs',
  'team/team.mjs', 'team/transport.mjs', 'team/members.mjs', 'team/invites.mjs', 'team/keybundle.mjs', 'team/relay.mjs',
  'assignments/assignments.mjs', 'outbox/outbox.mjs', 'ssh/remote-keys.mjs',
  'memory/memory-log.mjs', 'memory/memory-index.mjs', 'memory/memory-search.mjs', 'memory/memory-embed.mjs',
  'memory/memory-vec-sqlite.mjs', 'memory/memory-embed.example.json', 'memory/memory-archive.mjs',
  'codex-bridge/codex-bridge.mjs', 'codex-bridge/install-bridge.mjs',
];
for (const file of coreFiles) copy(`packages/core/${file}`, `core/${file}`);

// setup / onboarding scripts
const setupFiles = [
  'setup/setup.bat', 'setup/MMCAS-Install.bat', 'setup/MMCAS-Trial.bat', 'setup/MMCAS-doctor.bat',
  'setup/MMCAS-Agent.bat', 'setup/doctor.mjs', 'setup/doctor.bat', 'setup/diagnose.bat',
  'setup/enable-a2a.ps1', 'setup/enable-ssh.ps1', 'setup/init-relay.ps1', 'setup/update-ssh-command.mjs',
  'setup/sshd_config.template', 'setup/fix-ssh.bat', 'setup/start-sync.bat', 'setup/start-agent.bat',
  'setup/start-desktop.bat', 'setup/start-panel.bat', 'setup/start-bridge.bat', 'setup/mmcas.bat',
];
for (const file of setupFiles) copy(`packages/core/${file}`, `core/${file}`);

// v2.0 onboarding, runtime secret store, trial data
for (const file of ['setup/wizard.mjs', 'setup/doctor-lib.mjs', 'setup/plan-query.mjs', 'setup/setup-apply.ps1', 'secrets/store.mjs']) {
  copy(`packages/core/${file}`, `core/${file}`);
}
copy('packages/core/demo/trial-workspace', 'core/demo/trial-workspace');

// roles and shared skills (universal package always carries all roles)
for (const role of ['modeler', 'coder', 'writer']) {
  copy(`packages/${role}/role.md`, `core/roles/${role}/role.md`);
  if (existsSync(path.join(ROOT, 'packages', role, 'override.md'))) copy(`packages/${role}/override.md`, `core/roles/${role}/override.md`);
  if (existsSync(path.join(ROOT, 'packages', role, 'skills'))) copy(`packages/${role}/skills`, `core/roles/${role}/skills`);
}
copy('packages/modeler/role.md', 'core/role.md');
copy('packages/modeler/skills', 'core/skills');
if (existsSync(path.join(ROOT, 'packages', 'common', 'skills'))) copy('packages/common/skills', 'core/common-skills');

// experts, guide/reviewer, notices/audit, panel plugin
copy('packages/core/experts', 'core/experts');
copy('packages/guide', 'guide');
copy('packages/reviewer', 'reviewer');
copy('packages/core/notices', 'core/notices');
copy('packages/core/audit', 'core/audit');
copy('packages/core/a2a', 'core/a2a');
copy('packages/dsh-panel-mmcas', 'plugins/dsh-panel-mmcas');

// optional native assets
const vecExt = path.join(ROOT, 'vendor', 'sqlite-vec', 'vec0.dll');
if (existsSync(vecExt)) {
  mkdirSync(path.join(PKG, 'core', 'memory'), { recursive: true });
  cpSync(vecExt, path.join(PKG, 'core', 'memory', 'vec0.dll'));
} else {
  console.warn('提示: 未找到 vendor/sqlite-vec/vec0.dll，包内不含 sqlite-vec 加速（JSON 索引仍可用）');
}
const ptyDir = path.join(ROOT, 'vendor', 'node-pty', 'package');
if (existsSync(ptyDir)) {
  mkdirSync(path.join(PKG, 'core', 'terminal'), { recursive: true });
  cpSync(ptyDir, path.join(PKG, 'core', 'terminal', 'node-pty'), { recursive: true });
} else {
  console.warn('提示: 未找到 vendor/node-pty/package，包内终端使用 pipes 回退（PTY 不可用）');
}

// config templates
copy('packages/core/config/providers.example.yaml', '../config/providers.example.yaml');
if (existsSync(path.join(ROOT, 'packages', 'core', 'config', 'workspace-repo.example.txt'))) {
  copy('packages/core/config/workspace-repo.example.txt', '../config/workspace-repo.example.txt');
}
copy('packages/core/setup/setup.bat', '../setup.bat');
copy('VERSION', '../VERSION');
for (const launcher of ['MMCAS-Install.bat', 'MMCAS-Trial.bat', 'MMCAS-doctor.bat', 'MMCAS-Agent.bat']) {
  copy(`packages/core/setup/${launcher}`, `../${launcher}`);
}

// ---------------------------------------------------------------------------
// Normalize line endings/encoding: bat/cmd/ps1 -> CRLF + GBK (cmd native).
// ---------------------------------------------------------------------------
const CRLF_EXT = ['.bat', '.cmd', '.ps1'];
const GBK_EXT = ['.bat', '.cmd', '.ps1'];
function normalizeText(dir) {
  let n = 0;
  let gbk = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const result = normalizeText(file);
      n += result.n;
      gbk += result.gbk;
      continue;
    }
    const ext = path.extname(entry.name).toLowerCase();
    if (!CRLF_EXT.includes(ext)) continue;
    const raw = readFileSync(file);
    const text = raw.toString('utf8').replace(/\r?\n/g, '\r\n');
    if (text !== raw.toString('utf8')) {
      writeFileSync(file, text, 'utf8');
      n++;
    }
    if (GBK_EXT.includes(ext)) {
      const script = `$p='${file.replace(/'/g, "''")}'; [IO.File]::WriteAllText($p, [IO.File]::ReadAllText($p,[Text.Encoding]::UTF8), [Text.Encoding]::GetEncoding(936))`;
      const result = spawnSync('powershell', ['-NoProfile', '-Command', script], { encoding: 'utf8' });
      if (result.status !== 0) {
        console.error('GBK 转码失败:', file, result.stderr);
        process.exit(1);
      }
      gbk++;
    }
  }
  return { n, gbk };
}
const normalized = normalizeText(BUILD);
console.log(`归一化: ${normalized.n} 个文件行尾, ${normalized.gbk} 个 bat/cmd 转 GBK`);

// ---------------------------------------------------------------------------
// Build manifest: version / commit / builtAt / sha256 per file
// ---------------------------------------------------------------------------
function walkFiles(dir, base = dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(file, base, out);
    else if (entry.isFile()) out.push({ absolute: file, relative: path.relative(base, file).split(path.sep).join('/') });
  }
  return out;
}
const files = {};
for (const item of walkFiles(BUILD)) {
  if (item.relative === 'build-manifest.json') continue;
  files[item.relative] = createHash('sha256').update(readFileSync(item.absolute)).digest('hex');
}
const commit = (() => {
  const result = spawnSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8', cwd: ROOT });
  return result.status === 0 ? String(result.stdout || '').trim() : 'unknown';
})();
const manifest = { version, commit, builtAt: new Date().toISOString(), files };
writeFileSync(path.join(BUILD, 'build-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log(`构建清单: ${Object.keys(files).length} 个文件, version=${version}, commit=${commit}`);

// ---------------------------------------------------------------------------
// Public package post-mortem: refuse to ship credentials.
// ---------------------------------------------------------------------------
if (process.env.MMCAS_PACK_INJECT_TEST_SECRET === '1') {
  mkdirSync(path.join(PKG, 'secrets'), { recursive: true });
  writeFileSync(path.join(PKG, 'secrets', 'id_ed25519'), 'test-secret\n');
}
const verification = verifyPublicPackage(BUILD);
if (!verification.ok) {
  console.error('[pack] public package verification FAILED:');
  for (const violation of verification.violations) {
    console.error(`  - ${violation.file}: ${violation.message}`);
  }
  process.exit(1);
}
console.log('[pack] public package verification OK');

// ---------------------------------------------------------------------------
// Zip
// ---------------------------------------------------------------------------
let zip = '';
if (!NO_ZIP) {
  zip = path.join(OUT, `MMCAS-${version}-universal.zip`);
  rmSync(zip, { force: true });
  const compress = () => spawnSync('powershell', ['-NoProfile', '-Command',
    `Compress-Archive -Force -Path '${BUILD}\\*' -DestinationPath '${zip}'`], { encoding: 'utf8' });
  let result = compress();
  if (result.status !== 0 || !existsSync(zip)) result = compress();
  if (result.status !== 0 || !existsSync(zip)) {
    console.error('打包失败：zip 未生成', result.stderr || '');
    process.exit(1);
  }
  const sha = createHash('sha256').update(readFileSync(zip)).digest('hex');
  writeFileSync(`${zip}.sha256`, `${sha}  ${path.basename(zip)}\n`);
  console.log('打包完成:', zip);
  console.log('SHA-256:', sha);
} else {
  console.log('跳过 zip（--no-zip）');
}
console.log('构建目录:', BUILD);
