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

function runBat(dir, file, args = [], env = {}) {
  return spawnSync('cmd.exe', ['/d', '/s', '/c', file, ...args], {
    cwd: dir,
    encoding: 'utf8',
    timeout: 90000,
    env: { ...process.env, MMCAS_ROLE: undefined, ...env },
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
  copyFileSync(path.join(HERE, 'env.bat'), path.join(dir, 'pkg', 'core', 'setup', 'env.bat'));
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
  mkdirSync(path.join(dir, 'pkg', 'core', 'setup'), { recursive: true });
  copyFileSync(path.join(HERE, 'env.bat'), path.join(dir, 'pkg', 'core', 'setup', 'env.bat'));
  installNode(dir);
  const result = runBat(dir, 'setup.bat', ['--elevated']);
  const output = (result.stdout || '') + (result.stderr || '');
  check('SB3 非零退出', result.status !== 0, String(result.status));
  check('SB3 提示先运行 Install', /Run MMCAS-Install\.bat first/i.test(output), output.slice(0, 300));
}

console.log('\n[SB6] SSH 入站脚本使用 v2.0 布局');
{
  const ssh = readFileSync(path.join(HERE, 'enable-ssh.ps1'), 'utf8');
  check('SB6 openssh.zip 路径正确', !/\.\.\\\.\.\\pkg\\openssh\.zip/.test(ssh) && /\.\.\\\.\.\\openssh\.zip/.test(ssh), 'openssh path');
  check('SB6 读取运行时 master.pub', /secretsRoot|MmcasHome|MMCAS_HOME/i.test(ssh) && /master\.pub/i.test(ssh));
  check('SB6 读取运行时 remote-pubkeys', /secretsRoot|MmcasHome|MMCAS_HOME/i.test(ssh) && /remote-pubkeys\.json/i.test(ssh));
  const apply = readFileSync(path.join(HERE, 'setup-apply.ps1'), 'utf8');
  check('SB6 setup-apply 生成 remote-pubkeys.json', /remote-pubkeys\.json/.test(apply) && /remote-key\.pub/.test(apply));
  check('SB6 setup-apply 使用随包 ssh-keygen', /pkg\\git\\usr\\bin\\ssh-keygen\.exe/.test(apply));
  check('SB6 setup-apply 传递运行时 MMCAS_HOME', /MMCAS_HOME\s*=\s*\$mmcasHome/.test(apply));
  check('SB6 Tailscale 未就绪会失败', /传输方案需要 Tailscale/.test(apply));
  check('SB6 A2A 防火墙使用计划端口', /plan\.a2aPort/.test(apply));
}

console.log('\n[SB5] UAC 取消返回非零');
{
  const dir = path.join(ROOT, 'uac');
  mkdirSync(path.join(dir, 'pkg', 'core', 'setup'), { recursive: true });
  copyFileSync(path.join(HERE, 'setup.bat'), path.join(dir, 'setup.bat'));
  copyFileSync(path.join(HERE, 'plan-query.mjs'), path.join(dir, 'pkg', 'core', 'setup', 'plan-query.mjs'));
  copyFileSync(path.join(HERE, 'env.bat'), path.join(dir, 'pkg', 'core', 'setup', 'env.bat'));
  installNode(dir);
  writeFileSync(path.join(dir, 'pkg', 'core', 'setup', 'wizard.mjs'), `
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
const args = process.argv.slice(2);
const base = args[args.indexOf('--base') + 1] || process.cwd();
const planFile = path.join(base, 'config', 'install-plan.json');
if (args.includes('--plan-only')) {
  mkdirSync(path.dirname(planFile), { recursive: true });
  writeFileSync(planFile, JSON.stringify({ needsAdmin: true, mode: 'team', role: 'coder' }));
}
console.log(args.includes('--apply') ? 'WIZARD_APPLY' : 'WIZARD_PLAN');
process.exit(0);
`);
  const bin = path.join(ROOT, 'uac-bin');
  mkdirSync(bin, { recursive: true });
  // A real .exe (where.exe returns 1 for these args) so cmd finds it before
  // the system powershell.exe and the UAC failure path is exercised safely.
  copyFileSync(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'where.exe'), path.join(bin, 'powershell.exe'));
  const result = runBat(dir, 'setup.bat', ['--role', 'coder', '--mode', 'team'], { PATH: bin + path.delimiter + process.env.PATH });
  const output = (result.stdout || '') + (result.stderr || '');
  check('SB5 UAC 取消 exit1', result.status === 1, `${result.status} ${output.slice(0, 2000)}`);
  check('SB5 提示已取消', /cancelled|canceled/i.test(output), output.slice(0, 2000));
}

console.log('\n[SB7] Agent 校验安装计划模式');
{
  const dir = path.join(ROOT, 'agent-mode');
  mkdirSync(path.join(dir, 'config'), { recursive: true });
  copyFileSync(path.join(HERE, 'MMCAS-Agent.bat'), path.join(dir, 'MMCAS-Agent.bat'));
  const bin = path.join(ROOT, 'agent-bin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(path.join(bin, 'dsh.cmd'), '@echo off\r\necho AGENT_STARTED\r\nexit /b 0\r\n');
  const planFile = path.join(dir, 'config', 'install-plan.json');
  const env = { PATH: bin + path.delimiter + process.env.PATH };
  writeFileSync(planFile, JSON.stringify({ mode: 'solo' }));
  let result = runBat(dir, 'MMCAS-Agent.bat', [], env);
  let output = (result.stdout || '') + (result.stderr || '');
  check('SB7 solo 计划拒绝启动', result.status === 1, `${result.status} ${output.slice(0, 200)}`);
  check('SB7 提示改用 Trial', /not in team mode/i.test(output), output.slice(0, 300));
  check('SB7 solo 未启动 dsh', !/AGENT_STARTED/.test(output), output.slice(0, 300));
  writeFileSync(planFile, JSON.stringify({ mode: 'team' }));
  result = runBat(dir, 'MMCAS-Agent.bat', [], env);
  output = (result.stdout || '') + (result.stderr || '');
  check('SB7 team 计划允许启动', result.status === 0 && /AGENT_STARTED/.test(output), `${result.status} ${output.slice(0, 200)}`);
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
