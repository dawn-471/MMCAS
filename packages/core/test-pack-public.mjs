#!/usr/bin/env node
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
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
}

console.log('\n[PK2] 拒绝旧角色/edition');
{
  const role = run(['--out', path.join(ROOT, 'out-role'), '--no-zip', '--role', 'coder']);
  check('PK2 --role exit2', role.status === 2, `${role.status} ${(role.stderr || '').slice(0, 120)}`);
  const edition = run(['--out', path.join(ROOT, 'out-edition'), '--no-zip', '--edition', 'team']);
  check('PK2 --edition exit2', edition.status === 2, `${edition.status} ${(edition.stderr || '').slice(0, 120)}`);
}

rmSync(ROOT, { recursive: true, force: true });
console.log(`\n==== ${pass} passed, ${fail} failed ====`);
if (fail) process.exit(1);
