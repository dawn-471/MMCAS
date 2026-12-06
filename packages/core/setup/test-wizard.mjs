#!/usr/bin/env node
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, preflight } from './wizard.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.join(HERE, 'wizard.mjs');
const ROOT = mkdtempSync(path.join(tmpdir(), 'mmcas-wizard-'));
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
  return spawnSync(process.execPath, [CLI, ...args], {
    encoding: 'utf8',
    env: { ...process.env, ...env },
    timeout: 30000,
  });
}

console.log('\n[WZ1] parseArgs');
{
  const parsed = parseArgs(['--role', 'coder', '--mode', 'solo', '--non-interactive']);
  check('WZ1 role', parsed.role === 'coder', parsed.role);
  check('WZ1 mode', parsed.mode === 'solo', parsed.mode);
  check('WZ1 nonInteractive', parsed.nonInteractive === true);
  const paths = parseArgs(['--base', ROOT, '--mmcas-home', path.join(ROOT, 'home'), '--dsh-home', path.join(ROOT, 'dsh')]);
  check('WZ1 base 解析', paths.base === path.resolve(ROOT), paths.base);
  check('WZ1 mmcasHome 解析', paths.mmcasHome === path.resolve(ROOT, 'home'), paths.mmcasHome);
  check('WZ1 dshHome 解析', paths.dshHome === path.resolve(ROOT, 'dsh'), paths.dshHome);
  check('WZ1 默认 mode team', parseArgs([]).mode === 'team');
  check('WZ1 boolean 标记', parseArgs(['--plan-only', '--json', '--yes']).planOnly === true
    && parseArgs(['--plan-only', '--json', '--yes']).json === true
    && parseArgs(['--plan-only', '--json', '--yes']).yes === true);
}

console.log('\n[WZ2] 非交互缺 role');
{
  const result = run(['--mode', 'solo', '--non-interactive', '--plan-only', '--base', ROOT, '--mmcas-home', path.join(ROOT, 'home')]);
  check('WZ2 exit2', result.status === 2, String(result.status));
  check('WZ2 提示 role', /role|角色/i.test((result.stderr || '') + (result.stdout || '')), (result.stderr || result.stdout || '').trim().slice(0, 160));
}

console.log('\n[WZ3] 非法 role / mode');
{
  const badRole = run(['--role', 'nobody', '--mode', 'solo', '--non-interactive', '--plan-only', '--base', ROOT, '--mmcas-home', path.join(ROOT, 'home')]);
  check('WZ3 非法 role exit2', badRole.status === 2, String(badRole.status));
  const badMode = run(['--role', 'coder', '--mode', 'nope', '--non-interactive', '--plan-only', '--base', ROOT, '--mmcas-home', path.join(ROOT, 'home')]);
  check('WZ3 非法 mode exit2', badMode.status === 2, String(badMode.status));
}

console.log('\n[WZ4] 预检：假 dsh 通过');
{
  const bin = path.join(ROOT, 'bin-ok');
  mkdirSync(bin, { recursive: true });
  writeFileSync(path.join(bin, 'dsh.cmd'), '@echo off\r\necho 0.2.2-rc.5\r\n');
  const env = {
    ...process.env,
    PATH: bin + path.delimiter + process.env.PATH,
    LOCALAPPDATA: path.join(ROOT, 'empty-local'),
    MMCAS_DSH_HOME: path.join(ROOT, 'dsh'),
  };
  const result = await preflight({
    base: ROOT,
    mmcasHome: path.join(ROOT, 'home'),
    dshHome: path.join(ROOT, 'dsh'),
    role: 'coder',
    mode: 'solo',
    nonInteractive: true,
  }, { env });
  check('WZ4 ok', result.ok === true, JSON.stringify(result.counts));
  check('WZ4 dsh-cli ok', result.results.some((item) => item.id === 'dsh-cli' && item.level === 'ok'), JSON.stringify(result.results));
  const cli = run(['--role', 'coder', '--mode', 'solo', '--non-interactive', '--json', '--base', ROOT,
    '--mmcas-home', path.join(ROOT, 'home'), '--dsh-home', path.join(ROOT, 'dsh')], env);
  let json = null;
  try { json = JSON.parse(cli.stdout); } catch {}
  check('WZ4 CLI --json 预检', cli.status === 0 && json && json.stage === 'preflight' && json.ok === true, (cli.stderr || cli.stdout || '').slice(0, 200));
}

console.log('\n[WZ5] 预检：缺 dsh 需要用户操作');
{
  const emptyBin = path.join(ROOT, 'bin-empty');
  mkdirSync(emptyBin, { recursive: true });
  const env = {
    PATH: emptyBin,
    ComSpec: process.env.ComSpec,
    SYSTEMROOT: process.env.SYSTEMROOT,
    LOCALAPPDATA: path.join(ROOT, 'empty-local-2'),
    ProgramFiles: path.join(ROOT, 'empty-pf'),
    'ProgramFiles(x86)': path.join(ROOT, 'empty-pf86'),
    MMCAS_DSH_HOME: path.join(ROOT, 'dsh-missing'),
  };
  const result = await preflight({
    base: ROOT,
    mmcasHome: path.join(ROOT, 'home'),
    dshHome: path.join(ROOT, 'dsh-missing'),
    role: 'coder',
    mode: 'solo',
    nonInteractive: true,
  }, { env });
  check('WZ5 needsUserAction', result.ok === false && result.needsUserAction === true, JSON.stringify(result.counts));
  check('WZ5 给出 fix', result.results.some((item) => item.level === 'fail' && typeof item.fix === 'string' && item.fix.length > 0), JSON.stringify(result.results));
  const cli = run(['--role', 'coder', '--mode', 'solo', '--non-interactive', '--base', ROOT,
    '--mmcas-home', path.join(ROOT, 'home'), '--dsh-home', path.join(ROOT, 'dsh-missing')], env);
  check('WZ5 CLI exit1', cli.status === 1, String(cli.status));
  check('WZ5 CLI 打印 FAIL', /\[FAIL\]/.test((cli.stdout || '') + (cli.stderr || '')), (cli.stdout || cli.stderr || '').slice(0, 200));
}

console.log('\n[WZ6] 角色/模式/传输选择');
{
  const bin = path.join(ROOT, 'bin-ok');
  const env = {
    ...process.env,
    PATH: bin + path.delimiter + process.env.PATH,
    LOCALAPPDATA: path.join(ROOT, 'empty-local'),
    MMCAS_DSH_HOME: path.join(ROOT, 'dsh'),
  };
  const baseArgs = ['--role', 'coder', '--non-interactive', '--json', '--base', ROOT,
    '--mmcas-home', path.join(ROOT, 'home'), '--dsh-home', path.join(ROOT, 'dsh')];
  const solo = run(['--mode', 'solo', ...baseArgs], env);
  check('WZ6 solo 无 transport 通过', solo.status === 0, (solo.stderr || solo.stdout || '').slice(0, 160));
  const soloTransport = run(['--mode', 'solo', '--transport', 'github-only', ...baseArgs], env);
  check('WZ6 solo+transport exit2', soloTransport.status === 2, String(soloTransport.status));
  check('WZ6 solo+transport 提示', /solo.*transport|transport.*solo/i.test((soloTransport.stderr || '') + (soloTransport.stdout || '')), (soloTransport.stderr || '').slice(0, 160));
  const teamMissing = run(['--mode', 'team', ...baseArgs], env);
  check('WZ6 team 缺 transport exit2', teamMissing.status === 2, String(teamMissing.status));
  const relayMissing = run(['--mode', 'team', '--transport', 'relay-hybrid', ...baseArgs], env);
  check('WZ6 relay-hybrid 缺 URL exit2', relayMissing.status === 2, String(relayMissing.status));
  const relayOk = run(['--mode', 'team', '--transport', 'relay-hybrid', '--relay-url', 'ssh://relay.local', ...baseArgs], env);
  check('WZ6 relay-hybrid 带 URL 通过', relayOk.status === 0, (relayOk.stderr || relayOk.stdout || '').slice(0, 160));
  const github = run(['--mode', 'team', '--transport', 'github-only', '--repo', 'git@example.com:team/ws.git', ...baseArgs], env);
  check('WZ6 github-only 通过', github.status === 0, (github.stderr || github.stdout || '').slice(0, 160));
}

rmSync(ROOT, { recursive: true, force: true });
console.log(`\n==== ${pass} passed, ${fail} failed ====`);
if (fail) process.exit(1);
