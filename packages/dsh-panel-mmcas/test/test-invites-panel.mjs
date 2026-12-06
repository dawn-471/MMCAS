#!/usr/bin/env node
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { apply } from '../lib/index.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CORE = path.resolve(HERE, '..', '..', 'core');
const ROOT = mkdtempSync(path.join(tmpdir(), 'mmcas-invites-panel-'));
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
  repo: 'git@example/invites.git',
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
apply(ctx, { workspaceDir: WS, localDir: path.join(ROOT, 'local'), role: 'coder', port: 59177, autoSync: false, a2a: false, coreDir: CORE });
await waitPort(59177);

async function get(p) { const response = await fetch(`http://127.0.0.1:59177${p}`); return response.json(); }
async function post(p, body) {
  const response = await fetch(`http://127.0.0.1:59177${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
  return response.json();
}

console.log('\n[IP1] 生成邀请');
{
  let result = await post('/api/invites', { role: 'coder', ttlHours: 24 });
  check('IP1 生成成功', result.ok === true && !!result.token && !!result.bundle, JSON.stringify(result).slice(0, 180));
  check('IP1 不返回哈希', !result.invite.codeHash, JSON.stringify(result.invite));
  check('IP1 邀请文件落盘', existsSync(path.join(WS, 'invites.json')));
  const saved = JSON.parse(readFileSync(path.join(WS, 'invites.json'), 'utf8'));
  check('IP1 文件只存哈希', saved.invites[0].codeHash && saved.invites[0].codeHash !== result.token);
  let list = await get('/api/invites');
  check('IP1 列表脱敏', list.ok === true && list.invites[0].id === result.invite.id && !list.invites[0].codeHash, JSON.stringify(list.invites));
  result = await post('/api/invites', { role: 'nobody' });
  check('IP1 非法角色拒绝', result.ok === false, JSON.stringify(result));
  result = await post('/api/invites', { role: 'modeler', captain: true });
  check('IP1 captain 需确认', result.ok === false && /confirmCaptain/.test(result.error || ''), JSON.stringify(result));
  result = await post('/api/invites', { role: 'modeler', captain: true, confirmCaptain: true });
  check('IP1 captain 邀请', result.ok === true && result.invite.captain === true, JSON.stringify(result).slice(0, 160));
}

console.log('\n[IP2] 凭码认领');
{
  const made = await post('/api/invites', { role: 'writer', ttlHours: 24 });
  let result = await post('/api/members/claim', { token: made.token, device: 'new-device', person: 'N' });
  check('IP2 认领 writer', result.ok === true && result.member.role === 'writer' && result.member.device === 'new-device', JSON.stringify(result).slice(0, 180));
  check('IP2 邀请已标记使用', result.invite.usedBy === 'new-device' && !!result.invite.usedAt, JSON.stringify(result.invite));
  result = await post('/api/members/claim', { token: made.token, device: 'third-device' });
  check('IP2 一次性', result.ok === false && /已使用/.test(result.error || ''), JSON.stringify(result));
  const bad = await post('/api/members/claim', { token: 'not-a-token', device: 'x' });
  check('IP2 无效码', bad.ok === false && /无效/.test(bad.error || ''), JSON.stringify(bad));
  const saved = JSON.parse(readFileSync(path.join(WS, 'members.json'), 'utf8'));
  check('IP2 roster 落盘', saved.members.some((m) => m.device === 'new-device' && m.role === 'writer'));
}

console.log('\n==== ' + pass + ' passed, ' + fail + ' failed ====');
for (const fn of disposers) { try { fn(); } catch {} }
try { rmSync(ROOT, { recursive: true, force: true }); } catch {}
process.exit(fail === 0 ? 0 : 1);
