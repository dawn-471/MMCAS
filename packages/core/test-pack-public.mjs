#!/usr/bin/env node
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..');
const PACK = path.join(REPO, 'scripts', 'pack.mjs');
const ROOT = mkdtempSync(path.join(tmpdir(), 'mmcas-pack-public-'));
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

function run(args, env = {}) {
  return spawnSync(process.execPath, [PACK, ...args], {
    encoding: 'utf8',
    cwd: REPO,
    timeout: 300000,
    env: { ...process.env, ...env },
  });
}

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(file, out);
    else if (entry.isFile()) out.push(file);
  }
  return out;
}

console.log('\n[PK1] public-only 构建');
{
  const out = path.join(ROOT, 'out1');
  const result = run(['--out', out, '--no-zip']);
  const output = (result.stdout || '') + (result.stderr || '');
  check('PK1 exit0', result.status === 0, output.slice(-400));
  const build = path.join(out, 'MMCAS-universal');
  check('PK1 生成单一构建目录', existsSync(build) && statSync(build).isDirectory(), build);
  check('PK1 不含 pkg/secrets', !existsSync(path.join(build, 'pkg', 'secrets')));
  check('PK1 不含 providers.yaml', !existsSync(path.join(build, 'config', 'providers.yaml')));
  check('PK1 含 setup.bat', existsSync(path.join(build, 'setup.bat')));
  check('PK1 含核心插件', existsSync(path.join(build, 'pkg', 'plugins', 'dsh-panel-mmcas', 'package.json')));
  check('PK2 含 wizard', existsSync(path.join(build, 'pkg', 'core', 'setup', 'wizard.mjs')));
  check('PK2 含 ssh-command', existsSync(path.join(build, 'pkg', 'core', 'setup', 'ssh-command.mjs')));
  check('PK2 含 git-url', existsSync(path.join(build, 'pkg', 'core', 'team', 'git-url.mjs')));
  const artifacts = walk(build).filter((file) => {
    const rel = path.relative(build, file).split(path.sep).join('/');
    return /(^|\/)(?:test|tests|__tests__)(\/|$)/i.test(rel) || /(^|\/)(?:test|spec)(?:[.-][^/]*)?\.(?:mjs|js|cjs|mts|ts)$/i.test(rel);
  });
  check('PK2 不含测试文件', artifacts.length === 0, artifacts.slice(0, 5).join(', '));
  check('PK2 含 doctor-lib', existsSync(path.join(build, 'pkg', 'core', 'setup', 'doctor-lib.mjs')));
  check('PK2 含 secrets/store', existsSync(path.join(build, 'pkg', 'core', 'secrets', 'store.mjs')));
  check('PK2 含 setup-apply.ps1', existsSync(path.join(build, 'pkg', 'core', 'setup', 'setup-apply.ps1')));
  check('PK2 含 env.bat', existsSync(path.join(build, 'pkg', 'core', 'setup', 'env.bat')));
  check('PK2 不含旧 start-agent.bat', !existsSync(path.join(build, 'pkg', 'core', 'setup', 'start-agent.bat')));
  for (const dead of ['start-sync.bat', 'doctor.bat', 'mmcas.bat']) {
    check(`PK2 不含死启动器 ${dead}`, !existsSync(path.join(build, 'pkg', 'core', 'setup', dead)));
  }
  check('PK2 含 demo trial workspace', existsSync(path.join(build, 'pkg', 'core', 'demo', 'trial-workspace', 'tasks', 'T-DEMO001.md')));
  check('PK2 含 workspace-repo.example', existsSync(path.join(build, 'config', 'workspace-repo.example.txt')));
  check('PK2 不含 workspace-repo.txt', !existsSync(path.join(build, 'config', 'workspace-repo.txt')));
  for (const launcher of ['MMCAS-Install.bat', 'MMCAS-Trial.bat', 'MMCAS-doctor.bat', 'MMCAS-Agent.bat']) {
    check(`PK2 含 ${launcher}`, existsSync(path.join(build, launcher)));
  }
  check('PK2 VERSION', existsSync(path.join(build, 'VERSION')) && readFileSync(path.join(build, 'VERSION'), 'utf8').trim() === '2.0.0');
  check('PK2 LICENSE', existsSync(path.join(build, 'LICENSE')));
  check('PK2 README', existsSync(path.join(build, 'README.md')) && existsSync(path.join(build, 'README.en.md')));
  check('PK2 docs', existsSync(path.join(build, 'docs', 'install.md')));
  check('PK2 不含 logs/workspace', !existsSync(path.join(build, 'logs')) && !existsSync(path.join(build, 'workspace')));
  const manifestFile = path.join(build, 'build-manifest.json');
  let manifest = null;
  try { manifest = JSON.parse(readFileSync(manifestFile, 'utf8')); } catch {}
  check('PK2 manifest 可解析', manifest !== null);
  check('PK2 manifest 字段', manifest && manifest.version === '2.0.0' && typeof manifest.commit === 'string'
    && !Number.isNaN(Date.parse(manifest.builtAt)) && manifest.files && Object.keys(manifest.files).length > 20, JSON.stringify(manifest && { version: manifest.version, commit: manifest.commit, files: Object.keys(manifest.files || {}).length }));
  const sample = 'VERSION';
  check('PK2 manifest sha256 正确', manifest && manifest.files[sample] === createHash('sha256').update(readFileSync(path.join(build, sample))).digest('hex'));
  check('PK2 manifest 不含自身', manifest && !manifest.files['build-manifest.json']);
}

console.log('\n[PK2] 拒绝旧角色/edition');
{
  const role = run(['--out', path.join(ROOT, 'out-role'), '--no-zip', '--role', 'coder']);
  check('PK2 --role exit2', role.status === 2, `${role.status} ${(role.stderr || '').slice(0, 120)}`);
  const edition = run(['--out', path.join(ROOT, 'out-edition'), '--no-zip', '--edition', 'team']);
  check('PK2 --edition exit2', edition.status === 2, `${edition.status} ${(edition.stderr || '').slice(0, 120)}`);
  const equals = run(['--out', path.join(ROOT, 'out-equals'), '--no-zip', '--role=coder']);
  check('PK2 --role=coder exit2', equals.status === 2, `${equals.status} ${(equals.stderr || '').slice(0, 120)}`);
}

console.log('\n[PK3] 验尸阻断泄露');
{
  const injected = run(['--out', path.join(ROOT, 'out-secret'), '--no-zip'], { MMCAS_PACK_INJECT_TEST_SECRET: '1' });
  const output = (injected.stdout || '') + (injected.stderr || '');
  check('PK3 exit1', injected.status === 1, String(injected.status));
  check('PK3 报告 pkg/secrets 违规', /verification FAILED/i.test(output) && /pkg[\\/]secrets/.test(output), output.slice(-400));
}

rmSync(ROOT, { recursive: true, force: true });
console.log(`\n==== ${pass} passed, ${fail} failed ====`);
if (fail) process.exit(1);
