#!/usr/bin/env node
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildPlan, writePlanAtomic, parseArgs } from './wizard.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.join(HERE, 'wizard.mjs');
const ROOT = mkdtempSync(path.join(tmpdir(), 'mmcas-install-plan-'));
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

const base = path.join(ROOT, 'install');
mkdirSync(path.join(base, 'config'), { recursive: true });
writeFileSync(path.join(base, 'VERSION'), '2.0.0\n');

console.log('\n[IP1] solo 计划');
{
  const args = {
    base,
    mmcasHome: path.join(ROOT, 'home'),
    role: 'modeler',
    mode: 'solo',
    transport: null,
    repo: null,
    trialWorkspace: path.join(ROOT, 'trial', 'workspace'),
    relayUrl: '',
  };
  const plan = buildPlan(args);
  check('IP1 schemaVersion', plan.schemaVersion === 1);
  check('IP1 version', plan.mmcasVersion === '2.0.0', plan.mmcasVersion);
  check('IP1 mode solo', plan.mode === 'solo');
  check('IP1 transport null', plan.transport === null);
  check('IP1 repo null', plan.repo === null);
  check('IP1 secretsDir null', plan.secretsDir === null);
  check('IP1 needsAdmin false', plan.needsAdmin === false);
  check('IP1 trial 工作区', plan.trial && plan.trial.workspace === args.trialWorkspace, JSON.stringify(plan.trial));
  check('IP1 steps 全关', Object.values(plan.steps).every((step) => step.enabled === false), JSON.stringify(plan.steps));
  check('IP1 createdAt', typeof plan.createdAt === 'string' && !Number.isNaN(Date.parse(plan.createdAt)));
}

console.log('\n[IP2] tailscale team 计划');
{
  const args = {
    base,
    mmcasHome: path.join(ROOT, 'home2'),
    role: 'coder',
    mode: 'team',
    transport: 'tailscale-hybrid',
    repo: 'git@example.com:team/ws.git',
    tailscaleAuthKey: path.join(ROOT, 'ts-authkey.txt'),
    relayUrl: '',
  };
  const plan = buildPlan(args);
  check('IP2 needsAdmin true', plan.needsAdmin === true);
  check('IP2 secretsDir', plan.secretsDir === path.join(args.mmcasHome, 'secrets', 'coder'), plan.secretsDir);
  check('IP2 tailscale enabled', plan.steps.tailscale.enabled === true && plan.steps.tailscale.authKeyFile === args.tailscaleAuthKey);
  check('IP2 ssh/a2a/sync enabled', plan.steps.ssh.enabled === true && plan.steps.a2a.enabled === true && plan.steps.sync.enabled === true);
  check('IP2 trial null', plan.trial === null);
}

console.log('\n[IP3] github-only 计划');
{
  const plan = buildPlan({
    base,
    mmcasHome: path.join(ROOT, 'home3'),
    role: 'writer',
    mode: 'team',
    transport: 'github-only',
    repo: 'git@example.com:team/ws.git',
    relayUrl: '',
  });
  check('IP3 不需要管理员', plan.needsAdmin === false);
  check('IP3 tailscale/ssh/a2a 关闭', plan.steps.tailscale.enabled === false && plan.steps.ssh.enabled === false && plan.steps.a2a.enabled === false);
  check('IP3 sync 开启', plan.steps.sync.enabled === true);
}

console.log('\n[IP4] 原子写');
{
  const file = path.join(ROOT, 'atomic', 'install-plan.json');
  const plan = buildPlan({ base, mmcasHome: path.join(ROOT, 'home'), role: 'coder', mode: 'solo', trialWorkspace: path.join(ROOT, 'trial') });
  writePlanAtomic(file, plan);
  check('IP4 文件存在', existsSync(file));
  check('IP4 JSON 可解析', JSON.parse(readFileSync(file, 'utf8')).role === 'coder');
  check('IP4 无 tmp 残留', readdirSync(path.dirname(file)).every((name) => !name.endsWith('.tmp')), readdirSync(path.dirname(file)).join(','));
}

console.log('\n[IP5] CLI --plan-only');
{
  const bin = path.join(ROOT, 'bin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(path.join(bin, 'dsh.cmd'), '@echo off\r\necho 0.2.2-rc.5\r\n');
  const env = { ...process.env, PATH: bin + path.delimiter + process.env.PATH, MMCAS_DSH_HOME: path.join(ROOT, 'dsh') };
  const cliBase = path.join(ROOT, 'cli-install');
  mkdirSync(path.join(cliBase, 'config'), { recursive: true });
  writeFileSync(path.join(cliBase, 'VERSION'), '2.0.0\n');
  const result = spawnSync(process.execPath, [CLI, '--role', 'coder', '--mode', 'solo', '--non-interactive',
    '--plan-only', '--json', '--base', cliBase, '--mmcas-home', path.join(ROOT, 'cli-home'),
    '--dsh-home', path.join(ROOT, 'dsh'), '--trial-workspace', path.join(ROOT, 'cli-trial')], {
    encoding: 'utf8', env, timeout: 30000,
  });
  let json = null;
  try { json = JSON.parse(result.stdout); } catch {}
  check('IP5 exit0', result.status === 0, (result.stderr || result.stdout || '').slice(0, 200));
  check('IP5 stage plan', json && json.stage === 'plan', JSON.stringify(json && json.stage));
  const planFile = path.join(cliBase, 'config', 'install-plan.json');
  check('IP5 计划落盘', existsSync(planFile));
  const plan = existsSync(planFile) ? JSON.parse(readFileSync(planFile, 'utf8')) : {};
  check('IP5 solo 计划内容', plan.mode === 'solo' && plan.needsAdmin === false && plan.transport === null, JSON.stringify(plan));
  check('IP5 不创建 secrets', !existsSync(path.join(ROOT, 'cli-home', 'secrets')));
}

rmSync(ROOT, { recursive: true, force: true });
console.log(`\n==== ${pass} passed, ${fail} failed ====`);
if (fail) process.exit(1);
