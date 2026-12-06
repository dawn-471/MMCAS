#!/usr/bin/env node
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { apply } from '../lib/index.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CORE = path.resolve(HERE, '..', '..', 'core');
const ROOT = mkdtempSync(path.join(tmpdir(), 'mmcas-members-panel-'));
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
writeFileSync(path.join(WS, 'team.json'), JSON.stringify({
  version: 1,
  repo: 'git@example/members.git',
  tailscale: { enabled: true },
  captain: 'coder',
  deputy: 'writer',
  permissions: { mode: 'equal' },
  experts: { host: '', mode: 'observe' },
  transport: { profile: 'tailscale-hybrid' },
}, null, 2) + '\n');

const disposers = [];
const ctx = {
  logger: { info: () => {}, warn: () => {}, error: () => {} },
  sessions: { list: () => [] },
  agents: { get: () => null },
  tokenMeter: { measure: () => ({ totalTokens: 0, surfaceTokens: 0, nodes: [] }) },
  on: (event, fn) => { if (event === 'dispose') disposers.push(fn); },
};
apply(ctx, { workspaceDir: WS, localDir: path.join(ROOT, 'local'), role: 'coder', port: 59176, autoSync: false, a2a: false, coreDir: CORE });
await waitPort(59176);

async function get(p) { const response = await fetch(`http://127.0.0.1:59176${p}`); return response.json(); }
async function post(p, body) {
  const response = await fetch(`http://127.0.0.1:59176${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
  return response.json();
}

console.log('\n[MP1] 空 roster 与首人认领');
{
  let members = await get('/api/members');
  check('MP1 空 roster', members.ok === true && members.roster.members.length === 0 && !!members.device, JSON.stringify(members.device));
  check('MP1 doctor 提醒', members.doctor.ok === true && members.doctor.missing.length === 3, JSON.stringify(members.doctor.checks));
  let result = await post('/api/members/claim', { role: 'coder', person: 'C' });
  check('MP1 认领 coder', result.ok === true && result.member.role === 'coder' && result.member.device === members.device, JSON.stringify(result).slice(0, 180));
  check('MP1 members.json 落盘', existsSync(path.join(WS, 'members.json')));
  const saved = JSON.parse(readFileSync(path.join(WS, 'members.json'), 'utf8'));
  check('MP1 文件内容', saved.members.length === 1 && saved.members[0].role === 'coder');
  members = await get('/api/members');
  check('MP1 doctor local ok', members.doctor.checks.some((c) => c.id === 'local' && c.status === 'ok'));
}

console.log('\n[MP2] 冲突/captain/force');
{
  let result = await post('/api/members/claim', { device: 'other-device', role: 'coder' });
  check('MP2 角色冲突 409', result.ok === false && result.conflict === true, JSON.stringify(result));
  result = await post('/api/members/claim', { device: 'other-device', role: 'modeler', captain: true });
  check('MP2 captain 需确认', result.ok === false && /confirmCaptain/.test(result.error || ''), JSON.stringify(result));
  result = await post('/api/members/claim', { device: 'other-device', role: 'modeler', captain: true, confirmCaptain: true });
  check('MP2 captain 认领', result.ok === true && result.member.captain === true, JSON.stringify(result).slice(0, 160));
  check('MP2 captain 不一致可见', result.doctor.checks.some((c) => c.id === 'captain' && c.status === 'fail'), JSON.stringify(result.doctor.checks));
  result = await post('/api/members/claim', { device: 'third-device', role: 'coder', force: true, person: 'C2' });
  check('MP2 force 覆盖', result.ok === true && result.roster.members.find((m) => m.role === 'coder').device === 'third-device', JSON.stringify(result.roster));
  result = await post('/api/members/claim', { device: 'third-device', role: 'writer', person: 'C2' });
  check('MP2 同设备改角色', result.ok === true && result.roster.members.find((m) => m.device === 'third-device').role === 'writer', JSON.stringify(result.roster));
}

console.log('\n==== ' + pass + ' passed, ' + fail + ' failed ====');
for (const fn of disposers) { try { fn(); } catch {} }
try { rmSync(ROOT, { recursive: true, force: true }); } catch {}
process.exit(fail === 0 ? 0 : 1);
