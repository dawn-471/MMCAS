#!/usr/bin/env node
import { copyFileSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = mkdtempSync(path.join(tmpdir(), 'mmcas-setup-bat-'));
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

function sha(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

function runBat(dir, file, args = []) {
  return spawnSync('cmd.exe', ['/d', '/s', '/c', file, ...args], {
    cwd: dir,
    encoding: 'utf8',
    timeout: 60000,
    env: { ...process.env, MMCAS_ROLE: undefined },
  });
}

function installNode(dir) {
  const nodeDir = path.join(dir, 'pkg', 'node');
  mkdirSync(nodeDir, { recursive: true });
  const target = path.join(nodeDir, 'node.exe');
  try { linkSync(process.execPath, target); } catch { copyFileSync(process.execPath, target); }
}

console.log('\n[SB1] 旧包拒绝且不读写 secrets');
{
  const dir = path.join(ROOT, 'legacy');
  mkdirSync(path.join(dir, 'pkg', 'secrets', 'coder'), { recursive: true });
  copyFileSync(path.join(HERE, 'setup.bat'), path.join(dir, 'setup.bat'));
  const key = path.join(dir, 'pkg', 'secrets', 'coder', 'id_ed25519');
  const auth = path.join(dir, 'pkg', 'secrets', 'coder', 'authkey.txt');
  writeFileSync(key, 'PRIVATE-KEY-CONTENT\n');
  writeFileSync(auth, 'tskey-test-content\n');
  const before = [sha(key), sha(auth)];
  const result = runBat(dir, 'setup.bat');
  const output = (result.stdout || '') + (result.stderr || '');
  check('SB1 非零退出', result.status !== 0, String(result.status));
  check('SB1 打印 legacy 错误', /v2\.0 does not support legacy role packages/.test(output), output.slice(0, 300));
  check('SB1 secrets 内容不变', sha(key) === before[0] && sha(auth) === before[1]);
}

console.log('\n[SB2] v2 包走向导');
{
  const dir = path.join(ROOT, 'v2');
  mkdirSync(path.join(dir, 'pkg', 'core', 'setup'), { recursive: true });
  copyFileSync(path.join(HERE, 'setup.bat'), path.join(dir, 'setup.bat'));
  copyFileSync(path.join(HERE, 'plan-query.mjs'), path.join(dir, 'pkg', 'core', 'setup', 'plan-query.mjs'));
  installNode(dir);
  writeFileSync(path.join(dir, 'pkg', 'core', 'setup', 'wizard.mjs'), `
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
const args = process.argv.slice(2);
const base = args[args.indexOf('--base') + 1] || process.cwd();
const planFile = path.join(base, 'config', 'install-plan.json');
if (args.includes('--plan-only')) {
  mkdirSync(path.dirname(planFile), { recursive: true });
  writeFileSync(planFile, JSON.stringify({ needsAdmin: false, mode: 'solo', role: 'coder' }));
  console.log('WIZARD_PLAN_ONLY');
} else if (args.includes('--apply')) {
  console.log('WIZARD_APPLY');
}
process.exit(0);
`);
  const result = runBat(dir, 'setup.bat', ['--role', 'coder', '--mode', 'solo']);
  const output = (result.stdout || '') + (result.stderr || '');
  check('SB2 exit0', result.status === 0, output.slice(0, 400));
  check('SB2 调用 plan-only', output.includes('WIZARD_PLAN_ONLY'), output.slice(0, 300));
  check('SB2 调用 apply', output.includes('WIZARD_APPLY'), output.slice(0, 300));
  check('SB2 写出计划', existsSync(path.join(dir, 'config', 'install-plan.json')));
  check('SB2 读取 needsAdmin 无 PowerShell 错误', !/Get-Content|ConvertFrom-Json/.test(output), output.slice(0, 300));
}

console.log('\n[SB3] elevated 缺计划');
{
  const dir = path.join(ROOT, 'elevated');
  mkdirSync(dir, { recursive: true });
  copyFileSync(path.join(HERE, 'setup.bat'), path.join(dir, 'setup.bat'));
  installNode(dir);
  const result = runBat(dir, 'setup.bat', ['--elevated']);
  const output = (result.stdout || '') + (result.stderr || '');
  check('SB3 非零退出', result.status !== 0, String(result.status));
  check('SB3 提示先运行 Install', /Run MMCAS-Install\.bat first/i.test(output), output.slice(0, 300));
}

console.log('\n[SB4] 帮助与启动器');
{
  const dir = path.join(ROOT, 'help');
  mkdirSync(dir, { recursive: true });
  for (const name of ['setup.bat', 'MMCAS-Install.bat', 'MMCAS-Trial.bat', 'MMCAS-doctor.bat', 'MMCAS-Agent.bat']) {
    copyFileSync(path.join(HERE, name), path.join(dir, name));
    const result = runBat(dir, name, ['--help']);
    const output = (result.stdout || '') + (result.stderr || '');
    check(`SB4 ${name} --help`, result.status === 0 && /MMCAS/.test(output), `${result.status} ${output.slice(0, 120)}`);
  }
}

rmSync(ROOT, { recursive: true, force: true });
console.log(`\n==== ${pass} passed, ${fail} failed ====`);
if (fail) process.exit(1);
