#!/usr/bin/env node
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { apply } from '../lib/index.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CORE = path.resolve(HERE, '..', '..', 'core');
const ROOT = mkdtempSync(path.join(tmpdir(), 'mmcas-transport-panel-'));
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
  repo: 'git@example/transport.git',
  tailscale: { enabled: true },
  captain: 'coder',
  deputy: 'writer',
  permissions: { mode: 'equal' },
  experts: { host: '', mode: 'observe' },
  transport: { profile: 'github-only' },
}, null, 2) + '\n');

const disposers = [];
const ctx = {
  logger: { info: () => {}, warn: () => {}, error: () => {} },
  sessions: { list: () => [] },
  agents: { get: () => null },
  tokenMeter: { measure: () => ({ totalTokens: 0, surfaceTokens: 0, nodes: [] }) },
  on: (event, fn) => { if (event === 'dispose') disposers.push(fn); },
};
apply(ctx, { workspaceDir: WS, localDir: path.join(ROOT, 'local'), role: 'coder', port: 59175, autoSync: false, a2a: false, coreDir: CORE });
await waitPort(59175);

async function get(p) { const response = await fetch(`http://127.0.0.1:59175${p}`); return response.json(); }
async function post(p, body) {
  const response = await fetch(`http://127.0.0.1:59175${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
  return response.json();
}

console.log('\n[TPP1] 读取/切换 hybrid');
{
  let team = await get('/api/team');
  check('TPP1 读取 transport', team.team?.transport?.profile === 'github-only', JSON.stringify(team.team?.transport || {}));
  let result = await post('/api/team', { transport: { profile: 'tailscale-hybrid' } });
  check('TPP1 切换 hybrid', result.ok === true && result.team.transport.profile === 'tailscale-hybrid', JSON.stringify(result).slice(0, 180));
  const saved = JSON.parse(readFileSync(path.join(WS, 'team.json'), 'utf8'));
  check('TPP1 落盘 hybrid', saved.transport.profile === 'tailscale-hybrid' && saved.transport.fastPath === 'a2a', JSON.stringify(saved.transport));
  const doctor = await get('/api/transport/doctor');
  check('TPP1 doctor ok', doctor.ok === true && doctor.profile === 'tailscale-hybrid', JSON.stringify(doctor.checks || []).slice(0, 200));
  check('TPP1 doctor 检查 tailscale', doctor.checks.some((item) => item.id === 'tailscale' && item.status === 'ok'));
}

console.log('\n[TPP2] relay 校验/推荐');
{
  let result = await post('/api/team', { transport: { profile: 'relay-hybrid' } });
  check('TPP2 缺 relay URL 拒绝', result.ok === false && result.errors?.some((e) => e.code === 'relay_missing'), JSON.stringify(result));
  result = await post('/api/team', { transport: { profile: 'relay-hybrid', relay: { url: 'https://relay.example' } } });
  check('TPP2 relay-hybrid 保存', result.ok === true && result.team.transport.relay.url === 'https://relay.example', JSON.stringify(result).slice(0, 200));
  const doctor = await get('/api/transport/doctor');
  check('TPP2 doctor relay ok', doctor.checks.some((item) => item.id === 'relay' && item.status === 'ok'), JSON.stringify(doctor.checks));
  result = await post('/api/team', { transport: { profile: 'nope' } });
  check('TPP2 非法 profile 拒绝', result.ok === false && /profile/.test(result.error || ''), JSON.stringify(result));
  const rec = await post('/api/transport/recommend', { repo: 'git@example/x.git', tailscale: true, relay: '' });
  check('TPP2 推荐 hybrid', rec.ok === true && rec.profile === 'tailscale-hybrid', JSON.stringify(rec));
  const recRelay = await post('/api/transport/recommend', { repo: 'git@example/x.git', relay: 'https://relay' });
  check('TPP2 推荐 relay-hybrid', recRelay.profile === 'relay-hybrid', JSON.stringify(recRelay));
}

console.log('\n[TPP3] 显式选择与依赖错误');
{
  let result = await post('/api/team', { transport: { profile: '' } });
  check('TPP3 未选方案拒绝', result.ok === false && result.errors?.[0]?.code === 'transport_profile_missing', JSON.stringify(result));
  result = await post('/api/team', { repo: '', transport: { profile: 'github-only' } });
  check('TPP3 缺 repo 结构化错误', result.ok === false && result.errors?.some((e) => e.code === 'repo_missing' && /team.repo/.test(e.fix || '')), JSON.stringify(result));
  result = await post('/api/team', { repo: 'git@example/transport.git', tailscale: { enabled: false }, transport: { profile: 'tailscale-hybrid' } });
  check('TPP3 缺 Tailscale 结构化错误', result.ok === false && result.errors?.some((e) => e.code === 'tailscale_disabled'), JSON.stringify(result));
  result = await post('/api/team', { repo: 'git@example/transport.git', tailscale: { enabled: true }, transport: { profile: 'relay-hybrid', relay: { url: '' } } });
  check('TPP3 缺 relay 结构化错误', result.ok === false && result.errors?.some((e) => e.code === 'relay_missing' && /relay 地址/.test(e.fix || '')), JSON.stringify(result));
}

console.log('\n==== ' + pass + ' passed, ' + fail + ' failed ====');
for (const fn of disposers) { try { fn(); } catch {} }
try { rmSync(ROOT, { recursive: true, force: true }); } catch {}
process.exit(fail === 0 ? 0 : 1);
