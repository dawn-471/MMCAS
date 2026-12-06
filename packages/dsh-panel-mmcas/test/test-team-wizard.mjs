#!/usr/bin/env node
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { apply } from '../lib/index.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CORE = path.resolve(HERE, '..', '..', 'core');
const ROOT = mkdtempSync(path.join(tmpdir(), 'mmcas-team-wizard-'));
let pass = 0;
let fail = 0;
function check(name, condition, extra) {
  if (condition) { pass++; console.log('  PASS  ' + name + (extra ? '  [' + extra + ']' : '')); }
  else { fail++; console.log('  FAIL  ' + name + (extra ? '  [' + extra + ']' : '')); }
}
async function waitPort(port, tries = 50) {
  for (let i = 0; i < tries; i++) {
    try { const response = await fetch(`http://127.0.0.1:${port}/api/state`); if (response.ok) return true; } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return false;
}

const WS = path.join(ROOT, 'ws');
mkdirSync(path.join(WS, 'tasks'), { recursive: true });
mkdirSync(path.join(WS, 'notices'), { recursive: true });
const disposers = [];
const ctx = {
  logger: { info: () => {}, warn: () => {}, error: () => {} },
  sessions: { list: () => [] },
  agents: { get: () => null },
  tokenMeter: { measure: () => ({ totalTokens: 0, surfaceTokens: 0, nodes: [] }) },
  on: (event, fn) => { if (event === 'dispose') disposers.push(fn); },
};
apply(ctx, { workspaceDir: WS, localDir: path.join(ROOT, 'local'), role: 'coder', port: 59173, autoSync: false, a2a: false, coreDir: CORE });
await waitPort(59173);

async function get(p) { const response = await fetch(`http://127.0.0.1:59173${p}`); return response.json(); }
async function post(p, body) {
  const response = await fetch(`http://127.0.0.1:59173${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
  return response.json();
}

console.log('\n[TW1] 无 team.json → 向导写入');
{
  let team = await get('/api/team');
  check('TW1 初始 legacy', team.valid === true && team.exists === false && team.team.permissions.mode === 'legacy', JSON.stringify(team));
  let result = await post('/api/team', {
    repo: 'git@example/wizard.git',
    tailscale: { enabled: true },
    mode: 'equal',
    captain: 'coder',
    deputy: 'writer',
    experts: { host: 'coder', mode: 'observe' },
  });
  check('TW1 保存 equal', result.ok === true && result.team.permissions.mode === 'equal', JSON.stringify(result).slice(0, 160));
  check('TW1 文件落盘', existsSync(path.join(WS, 'team.json')));
  const raw = JSON.parse(readFileSync(path.join(WS, 'team.json'), 'utf8'));
  check('TW1 字段', raw.captain === 'coder' && raw.deputy === 'writer' && raw.repo === 'git@example/wizard.git' && raw.tailscale.enabled === true);
  const state = await get('/api/state');
  check('TW1 能力位刷新', state.capabilities?.mode === 'equal' && state.capabilities?.createCard === true, JSON.stringify(state.capabilities || {}));
}

console.log('\n[TW2] 非法配置与修复');
{
  let result = await post('/api/team', { captain: 'nobody' });
  check('TW2 非法 captain 拒绝', result.ok === false && /captain/.test(result.error || ''), JSON.stringify(result));
  writeFileSync(path.join(WS, 'team.json'), JSON.stringify({ version: 1, captain: 'nobody', permissions: { mode: 'equal' } }) + '\n');
  const state = await get('/api/state');
  check('TW2 非法配置可见', state.teamValid === false && /captain/.test(state.teamError || ''), JSON.stringify({ valid: state.teamValid, error: state.teamError }));
  result = await post('/api/team', { captain: 'modeler', mode: 'equal' });
  check('TW2 修复成功', result.ok === true && result.team.captain === 'modeler', JSON.stringify(result).slice(0, 160));
  const fixed = JSON.parse(readFileSync(path.join(WS, 'team.json'), 'utf8'));
  check('TW2 文件已修复', fixed.captain === 'modeler');
}

console.log('\n[TW3] 队长变更确认');
{
  let result = await post('/api/team', { captain: 'coder', mode: 'equal' });
  check('TW3 当前非队长改回被拒', result.ok === false && /确认/.test(result.error || ''), JSON.stringify(result));
  result = await post('/api/team', { captain: 'coder', mode: 'equal', confirmCaptain: true });
  check('TW3 confirm 后可改', result.ok === true && result.team.captain === 'coder', JSON.stringify(result).slice(0, 160));
}

console.log('\n==== ' + pass + ' passed, ' + fail + ' failed ====');
for (const fn of disposers) { try { fn(); } catch {} }
try { rmSync(ROOT, { recursive: true, force: true }); } catch {}
process.exit(fail === 0 ? 0 : 1);
