#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_TEAM,
  capabilities,
  nextCardId,
  normalizeTeam,
  parseCardId,
  readTeam,
  validateTeam,
} from './team.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.join(HERE, 'team.mjs');
const ROOT = mkdtempSync(path.join(tmpdir(), 'mmcas-team-test-'));
let pass = 0;
let fail = 0;
function check(name, condition, extra) {
  if (condition) { pass++; console.log('  PASS  ' + name + (extra ? '  [' + extra + ']' : '')); }
  else { fail++; console.log('  FAIL  ' + name + (extra ? '  [' + extra + ']' : '')); }
}
function run(args) {
  const result = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });
  return { code: result.status, out: ((result.stdout || '') + (result.stderr || '')).trim() };
}

console.log('\n[T1] 缺失 team.json = legacy 默认');
{
  const ws = path.join(ROOT, 'legacy');
  mkdirSync(ws, { recursive: true });
  const info = readTeam(ws);
  check('T1 exists=false', info.exists === false);
  check('T1 mode=legacy', info.team.permissions.mode === 'legacy');
  check('T1 captain=modeler', info.team.captain === 'modeler');
  check('T1 无错误', info.error === null);
}

console.log('\n[T2] init/show/validate');
{
  const ws = path.join(ROOT, 'equal');
  mkdirSync(ws, { recursive: true });
  let result = run(['init', ws, '--mode', 'equal', '--captain', 'coder', '--deputy', 'writer', '--repo', 'git@example/x.git', '--tailscale', 'on']);
  check('T2 init exit 0', result.code === 0, result.out);
  const file = path.join(ws, 'team.json');
  check('T2 team.json 存在', existsSync(file));
  const raw = JSON.parse(readFileSync(file, 'utf8'));
  check('T2 mode/captain/deputy', raw.permissions.mode === 'equal' && raw.captain === 'coder' && raw.deputy === 'writer');
  check('T2 repo/tailscale', raw.repo === 'git@example/x.git' && raw.tailscale.enabled === true);
  result = run(['show', ws, '--json']);
  check('T2 show exit 0', result.code === 0 && /"mode": "equal"/.test(result.out), result.out.slice(0, 80));
  result = run(['validate', ws]);
  check('T2 validate OK', result.code === 0 && /OK/.test(result.out), result.out);
  result = run(['init', ws, '--mode', 'equal']);
  check('T2 重复 init 被拒', result.code !== 0 && /--force/.test(result.out), result.out.slice(0, 80));
  result = run(['init', ws, '--mode', 'equal', '--force']);
  check('T2 --force 覆盖', result.code === 0, result.out);
}

console.log('\n[T3] setup --yes');
{
  const ws = path.join(ROOT, 'setup');
  mkdirSync(ws, { recursive: true });
  const result = run(['setup', ws, '--yes', '--repo', 'git@example/setup.git', '--captain', 'writer', '--deputy', 'coder', '--host', 'writer', '--experts', 'observe', '--tailscale', 'off']);
  check('T3 setup exit 0', result.code === 0, result.out);
  const raw = JSON.parse(readFileSync(path.join(ws, 'team.json'), 'utf8'));
  check('T3 setup captain/deputy', raw.captain === 'writer' && raw.deputy === 'coder');
  check('T3 setup tailscale off', raw.tailscale.enabled === false);
  check('T3 setup experts', raw.experts.host === 'writer' && raw.experts.mode === 'observe');
}

console.log('\n[T4] 非法配置');
{
  const ws = path.join(ROOT, 'bad');
  mkdirSync(ws, { recursive: true });
  writeFileSync(path.join(ws, 'team.json'), JSON.stringify({ version: 1, captain: 'nobody' }));
  const info = readTeam(ws);
  check('T4 非法 captain 报错', !!info.error && /captain/.test(info.error), info.error || '');
  const result = run(['validate', ws]);
  check('T4 validate exit 1', result.code !== 0, result.out.slice(0, 80));
  const invalid = validateTeam({ version: 1, captain: 'coder', permissions: { mode: 'nope' } });
  check('T4 validateTeam 捕获非法 mode', !invalid.ok, invalid.errors.join('; '));
}

console.log('\n[T5] 能力位');
{
  const legacy = normalizeTeam({ version: 1, permissions: { mode: 'legacy' }, captain: 'modeler' });
  check('T6 legacy modeler 可建卡', capabilities(legacy, 'modeler').createCard);
  check('T6 legacy coder 不可建卡', !capabilities(legacy, 'coder').createCard);
  check('T6 legacy coder 是回程卡来源', capabilities(legacy, 'coder').backCard);
  check('T6 legacy coder 不可远程控制', !capabilities(legacy, 'coder').remoteControl);
  const equal = normalizeTeam({ version: 1, permissions: { mode: 'equal' }, captain: 'coder' });
  check('T6 equal 全员可建卡', capabilities(equal, 'modeler').createCard && capabilities(equal, 'coder').createCard && capabilities(equal, 'writer').createCard);
  check('T6 equal captain 可改任意卡', capabilities(equal, 'coder').changeAnyCard);
  check('T6 equal 非 captain 不可改任意卡', !capabilities(equal, 'writer').changeAnyCard);
  check('T6 equal 全员可远程控制', capabilities(equal, 'writer').remoteControl);
  check('T5 captain 管理专家', capabilities(equal, 'coder').manageExperts && !capabilities(equal, 'writer').manageExperts);
}

console.log('\n[T5] 卡号');
{
  const legacy = normalizeTeam({ version: 1, permissions: { mode: 'legacy' }, captain: 'modeler' });
  check('T6 legacy 首卡 T-001', nextCardId([], legacy, 'modeler') === 'T-001');
  check('T6 legacy 递增', nextCardId([{ id: 'T-001' }, { id: 'T-009' }], legacy, 'coder') === 'T-010');
  const equal = normalizeTeam({ version: 1, permissions: { mode: 'equal' }, captain: 'coder' });
  check('T6 equal coder T-C001', nextCardId([], equal, 'coder') === 'T-C001');
  check('T6 equal writer T-W001', nextCardId([{ id: 'T-C001' }], equal, 'writer') === 'T-W001');
  check('T6 equal 前缀内递增', nextCardId([{ id: 'T-C001' }, { id: 'T-C002' }, { id: 'T-W009' }], equal, 'coder') === 'T-C003');
  check('T6 legacy 卡不占前缀序号', nextCardId([{ id: 'T-009' }, { id: 'T-C001' }], equal, 'coder') === 'T-C002');
  const parsed = parseCardId('T-M007');
  check('T6 parse 前缀', parsed && parsed.prefix === 'M' && parsed.role === 'modeler' && parsed.num === 7);
  check('T6 parse legacy', parseCardId('T-007')?.legacy === true);
  check('T6 parse 非法', parseCardId('T-X001') === null);
}

console.log('\n[T6] 默认配置');
{
  check('T7 DEFAULT_TEAM legacy', DEFAULT_TEAM.permissions.mode === 'legacy');
  check('T7 DEFAULT_TEAM captain modeler', DEFAULT_TEAM.captain === 'modeler');
  check('T7 DEFAULT_TEAM sync.hint', DEFAULT_TEAM.sync.hint === true);
  check('T7 DEFAULT_TEAM stage.stallMin', DEFAULT_TEAM.stage.stallMin === 30);
  const configured = normalizeTeam({ version: 1, captain: 'modeler', permissions: { mode: 'equal' }, sync: { hint: false }, stage: { stallMin: 12 }, roleModels: { coder: 'coder-model' } });
  check('T7 sync/stage/roleModels 生效', configured.sync.hint === false && configured.stage.stallMin === 12 && configured.roleModels.coder === 'coder-model', JSON.stringify({ sync: configured.sync, stage: configured.stage, roleModels: configured.roleModels }));
  const invalid = validateTeam({ ...configured, stage: { stallMin: 0 } });
  check('T7 stage.stallMin 非法拒绝', invalid.ok === false && invalid.errors.some((e) => /stallMin/.test(e)), JSON.stringify(invalid.errors));
}

console.log('\n==== ' + pass + ' passed, ' + fail + ' failed ====');
try { rmSync(ROOT, { recursive: true, force: true }); } catch {}
process.exit(fail === 0 ? 0 : 1);
