#!/usr/bin/env node
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { apply } from '../lib/index.js';

const ROOT = mkdtempSync(path.join(tmpdir(), 'mmcas-remote-lease-'));
let pass = 0;
let fail = 0;
function check(name, condition, extra) {
  if (condition) { pass++; console.log('  PASS  ' + name + (extra ? '  [' + extra + ']' : '')); }
  else { fail++; console.log('  FAIL  ' + name + (extra ? '  [' + extra + ']' : '')); }
}
async function waitFor(fn, timeoutMs = 8000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const value = await fn();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 120));
  }
  return null;
}
async function start(port, role, a2a, localDir) {
  const disposers = [];
  const ctx = {
    logger: { info: () => {}, warn: () => {}, error: () => {} },
    sessions: { list: () => [] },
    agents: { get: () => null },
    tokenMeter: { measure: () => ({ totalTokens: 0, surfaceTokens: 0, nodes: [] }) },
    on: (event, fn) => { if (event === 'dispose') disposers.push(fn); },
  };
  apply(ctx, { workspaceDir: WS, localDir, role, port, autoSync: false, a2a });
  await waitFor(async () => { try { return (await fetch(`http://127.0.0.1:${port}/api/state`)).ok ? true : null; } catch { return null; } });
  await waitFor(async () => {
    try { const r = await fetch(`http://127.0.0.1:${port}/api/a2a/status`); const j = await r.json(); return j.running ? true : null; } catch { return null; }
  });
  return {
    async post(p, body) {
      const response = await fetch(`http://127.0.0.1:${port}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
      return response.json();
    },
    async get(p) { const response = await fetch(`http://127.0.0.1:${port}${p}`); return response.json(); },
    dispose() { for (const fn of disposers) { try { fn(); } catch {} } },
  };
}

const WS = path.join(ROOT, 'ws');
mkdirSync(path.join(WS, 'tasks'), { recursive: true });
mkdirSync(path.join(WS, 'notices'), { recursive: true });
writeFileSync(path.join(WS, 'team.json'), JSON.stringify({
  version: 1,
  captain: 'modeler',
  permissions: { mode: 'equal' },
}, null, 2) + '\n');

const coder = await start(59190, 'coder', { token: 'shared-token', bind: '127.0.0.1', port: 19540, peers: { modeler: { ip: '127.0.0.1', port: 19541, online: true } } }, path.join(ROOT, 'local-coder'));
mkdirSync(path.join(ROOT, 'local-modeler'), { recursive: true });
writeFileSync(path.join(ROOT, 'local-modeler', 'devices.json'), JSON.stringify({ coder: { ip: '127.0.0.1', user: 'test' } }) + '\n');
const modeler = await start(59191, 'modeler', { token: 'shared-token', bind: '127.0.0.1', port: 19541, peers: { coder: { ip: '127.0.0.1', port: 19540, online: true } } }, path.join(ROOT, 'local-modeler'));

console.log('\n[RL1] 请求/批准/lease');
{
  const before = await modeler.post('/api/exec', { role: 'coder', cmd: 'echo hi' });
  check('RL1 无 lease 拒绝', before.ok === false && before.needsLease === true, JSON.stringify(before));
  const request = await modeler.post('/api/remote/request', { target: 'coder', reason: 'check env', minutes: 15 });
  check('RL1 请求已发', request.ok === true && /^RR-/.test(request.id || ''), JSON.stringify(request));
  const pending = await waitFor(async () => {
    const status = await coder.get('/api/remote/status');
    return status.pendingIn?.find((item) => item.requester === 'modeler') || null;
  });
  check('RL1 目标端待批准', !!pending && pending.reason === 'check env', JSON.stringify(pending || {}));
  const approve = await coder.post('/api/remote/approve', { id: pending.id, minutes: 15 });
  check('RL1 批准', approve.ok === true && approve.expiresAt, JSON.stringify(approve));
  const lease = await waitFor(async () => {
    const status = await modeler.get('/api/remote/status');
    return status.leases?.find((item) => item.target === 'coder') || null;
  });
  check('RL1 发起端拿到 lease', !!lease && Date.parse(lease.expiresAt) > Date.now(), JSON.stringify(lease || {}));
  const after = await modeler.post('/api/exec', { role: 'coder', cmd: 'echo hi' });
  check('RL1 lease 放行到设备检查', after.needsLease !== true && /私钥|未上线|缺少用户名/.test(after.error || ''), JSON.stringify(after));
}

console.log('\n[RL2] 拒绝');
{
  const request = await modeler.post('/api/remote/request', { target: 'coder', reason: 'again', minutes: 5 });
  const pending = await waitFor(async () => {
    const status = await coder.get('/api/remote/status');
    return status.pendingIn?.find((item) => item.id === request.id) || null;
  });
  check('RL2 待批准', !!pending, JSON.stringify(pending || {}));
  const denied = await coder.post('/api/remote/deny', { id: request.id });
  check('RL2 拒绝', denied.ok === true, JSON.stringify(denied));
  const status = await waitFor(async () => {
    const s = await modeler.get('/api/remote/status');
    return s.recent?.some((item) => item.id === request.id && item.status === 'denied') ? s : null;
  });
  check('RL2 发起端 denied', !!status, '');
}

console.log('\n==== ' + pass + ' passed, ' + fail + ' failed ====');
coder.dispose();
modeler.dispose();
try { rmSync(ROOT, { recursive: true, force: true }); } catch {}
process.exit(fail === 0 ? 0 : 1);
