#!/usr/bin/env node
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..');
const ROOT = mkdtempSync(path.join(tmpdir(), 'mmcas-write-config-v2-'));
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

function makeBase(name) {
  const base = path.join(ROOT, name);
  mkdirSync(path.join(base, 'pkg', 'core'), { recursive: true });
  mkdirSync(path.join(base, 'pkg', 'plugins', 'dsh-panel-mmcas'), { recursive: true });
  mkdirSync(path.join(base, 'config'), { recursive: true });
  mkdirSync(path.join(base, 'workspace'), { recursive: true });
  copyFileSync(path.join(REPO, 'packages', 'coder', 'role.md'), path.join(base, 'pkg', 'core', 'role.md'));
  copyFileSync(path.join(REPO, 'packages', 'core', 'standard-preset-021.yml'), path.join(base, 'pkg', 'core', 'standard-preset-021.yml'));
  copyFileSync(path.join(REPO, 'packages', 'core', 'config', 'providers.example.yaml'), path.join(base, 'config', 'providers.example.yaml'));
  writeFileSync(path.join(base, 'pkg', 'core', 'register-workspace.mjs'), 'process.exit(0);\n');
  return base;
}

function run(base, args, env = {}) {
  return spawnSync(process.execPath, [
    path.join(REPO, 'packages', 'core', 'write-config.mjs'),
    '--role', 'coder',
    '--base', base,
    '--dsh-home', path.join(ROOT, 'dsh-home', path.basename(base)),
    ...args,
  ], {
    encoding: 'utf8',
    env: { ...process.env, MMCAS_HOME: path.join(ROOT, 'home'), MMCAS_FORCE_DESKTOP: '1', ...env },
    timeout: 30000,
  });
}

console.log('\n[WC2] 运行时密钥目录 + repo 覆盖');
{
  const base = makeBase('ok');
  const secrets = path.join(ROOT, 'secrets', 'coder');
  mkdirSync(secrets, { recursive: true });
  writeFileSync(path.join(secrets, 'provider.key'), 'sk-live-should-not-leak\n');
  const repo = 'git@github.com:example/mmcas-workspace.git';
  const result = run(base, ['--secrets-dir', secrets, '--repo', repo]);
  check('WC2 exit0', result.status === 0, (result.stderr || result.stdout || '').trim().slice(0, 200));
  const sync = JSON.parse(readFileSync(path.join(base, 'config', 'sync.config.json'), 'utf8'));
  check('WC2 repoDir 指向 base/workspace', sync.repoDir === path.join(base, 'workspace').replace(/\\/g, '/'), sync.repoDir);
  const providers = readFileSync(path.join(base, 'config', 'providers.yaml'), 'utf8');
  check('WC2 providers 不含真实 key', !providers.includes('sk-live-should-not-leak'), 'leak');
  check('WC2 providers 保留占位符', providers.includes('sk-your-key-here'));
  check('WC2 workspace-repo.txt 写入', existsSync(path.join(base, 'config', 'workspace-repo.txt')) && readFileSync(path.join(base, 'config', 'workspace-repo.txt'), 'utf8').trim() === repo);
  check('WC2 安装目录没有 pkg/secrets', !existsSync(path.join(base, 'pkg', 'secrets')));
}

console.log('\n[WC3] 拒绝旧包 pkg/secrets');
{
  const base = makeBase('legacy');
  mkdirSync(path.join(base, 'pkg', 'secrets', 'coder'), { recursive: true });
  writeFileSync(path.join(base, 'pkg', 'secrets', 'coder', 'apikey.txt'), 'sk-legacy\n');
  const result = run(base, []);
  check('WC3 exit2', result.status === 2, String(result.status));
  check('WC3 提示旧包不受支持', /旧包|legacy|v2\.0/i.test((result.stderr || '') + (result.stdout || '')), (result.stderr || result.stdout || '').trim().slice(0, 180));
}

console.log('\n[WC4] 未给 --repo 不写 workspace-repo.txt');
{
  const base = makeBase('no-repo');
  const result = run(base, []);
  check('WC4 exit0', result.status === 0, (result.stderr || result.stdout || '').trim().slice(0, 160));
  check('WC4 无 workspace-repo.txt', !existsSync(path.join(base, 'config', 'workspace-repo.txt')));
}

rmSync(ROOT, { recursive: true, force: true });
console.log(`\n==== ${pass} passed, ${fail} failed ====`);
if (fail) process.exit(1);
