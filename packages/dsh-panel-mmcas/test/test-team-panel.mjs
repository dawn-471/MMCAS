#!/usr/bin/env node
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { apply } from '../lib/index.js';

const ROOT = mkdtempSync(path.join(tmpdir(), 'mmcas-team-panel-'));
let pass = 0;
let fail = 0;
function check(name, condition, extra) {
  if (condition) { pass++; console.log('  PASS  ' + name + (extra ? '  [' + extra + ']' : '')); }
  else { fail++; console.log('  FAIL  ' + name + (extra ? '  [' + extra + ']' : '')); }
}
function makeWs(name, team) {
  const ws = path.join(ROOT, name);
  mkdirSync(path.join(ws, 'tasks'), { recursive: true });
  mkdirSync(path.join(ws, 'notices'), { recursive: true });
  if (team) writeFileSync(path.join(ws, 'team.json'), JSON.stringify(team, null, 2) + '\n');
  return ws;
}
async function waitPort(port, tries = 50) {
  for (let i = 0; i < tries; i++) {
    try { const response = await fetch(`http://127.0.0.1:${port}/api/state`); if (response.ok) return true; } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return false;
}
// Fixed 5xxxx/4xxxx test ports can fall inside WinNAT/Hyper-V reserved ranges
// on CI runners. Allocate ephemeral ports instead.
async function freePort() {
  return await new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
}
async function startInstance({ ws, localDir, port, role }) {
  const disposers = [];
  const ctx = {
    logger: { info: () => {}, warn: () => {}, error: () => {} },
    sessions: { list: () => [] },
    agents: { get: () => null },
    tokenMeter: { measure: () => ({ totalTokens: 0, surfaceTokens: 0, nodes: [] }) },
    on: (event, fn) => { if (event === 'dispose') disposers.push(fn); },
  };
  apply(ctx, { workspaceDir: ws, localDir, role, port, autoSync: false, a2a: false });
  if (!(await waitPort(port))) throw new Error('panel not up on ' + port);
  return {
    async get(p) { const response = await fetch(`http://127.0.0.1:${port}${p}`); return response.json(); },
    async post(p, body) {
      const response = await fetch(`http://127.0.0.1:${port}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
      return response.json();
    },
    async put(p, body) {
      const response = await fetch(`http://127.0.0.1:${port}${p}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
      return response.json();
    },
    dispose() { for (const fn of disposers) { try { fn(); } catch {} } },
  };
}

const equalTeam = {
  version: 1,
  repo: 'git@example/x.git',
  tailscale: { enabled: true },
  captain: 'coder',
  deputy: 'writer',
  permissions: { mode: 'equal' },
  experts: { host: '', mode: 'observe' },
};

let legacy;
let coder;
let modeler;
let writer;

console.log('\n[PT1] legacy 权限');
{
  const ws = makeWs('legacy', null);
  legacy = await startInstance({ ws, localDir: path.join(ROOT, 'local-legacy'), port: await freePort(), role: 'coder' });
  const state = await legacy.get('/api/state');
  check('PT1 legacy mode', state.capabilities?.mode === 'legacy', JSON.stringify(state.capabilities || {}));
  check('PT1 legacy coder createCard=false', state.capabilities?.createCard === false);
  const created = await legacy.post('/api/tasks', { title: 'x', owner: 'coder' });
  check('PT1 legacy coder 建卡 403', created.ok === false && /创建任务卡不可用/.test(created.error || ''), JSON.stringify(created));
}

console.log('\n[PT2] equal 三端建卡');
{
  const ws = makeWs('equal', equalTeam);
  const local = path.join(ROOT, 'local-equal');
  coder = await startInstance({ ws, localDir: local, port: await freePort(), role: 'coder' });
  modeler = await startInstance({ ws, localDir: local, port: await freePort(), role: 'modeler' });
  writer = await startInstance({ ws, localDir: local, port: await freePort(), role: 'writer' });
  const coderState = await coder.get('/api/state');
  check('PT2 equal mode/captain', coderState.capabilities?.mode === 'equal' && coderState.capabilities?.captain === true, JSON.stringify(coderState.team || {}));
  let result = await coder.post('/api/tasks', { title: 'coder 卡', owner: 'writer', priority: 'P0' });
  check('PT2 coder 建卡 T-C001', result.ok === true && result.id === 'T-C001', JSON.stringify(result));
  const coderCard = readFileSync(path.join(ws, 'tasks', 'T-C001.md'), 'utf8');
  check('PT2 createdBy=coder/owner=writer', /^createdBy: coder$/m.test(coderCard) && /^owner: writer$/m.test(coderCard));
  result = await modeler.post('/api/tasks', { title: 'modeler 卡', owner: 'modeler' });
  check('PT2 modeler 建卡 T-M001', result.ok === true && result.id === 'T-M001', JSON.stringify(result));
  result = await writer.post('/api/tasks', { title: 'writer 卡', owner: 'writer' });
  check('PT2 writer 建卡 T-W001', result.ok === true && result.id === 'T-W001', JSON.stringify(result));
}

console.log('\n[PT3] 单写者/captain/owner 变更');
{
  let result = await modeler.put('/api/tasks', { id: 'T-C001', status: 'doing' });
  check('PT3 非 owner 改卡 403', result.ok === false && /captain/.test(result.error || ''), JSON.stringify(result));
  result = await writer.put('/api/tasks', { id: 'T-C001', status: 'doing' });
  check('PT3 owner=writer 可认领', result.ok === true, JSON.stringify(result));
  result = await coder.put('/api/tasks', { id: 'T-C001', status: 'done' });
  check('PT3 captain 兜底完成', result.ok === true, JSON.stringify(result));
  result = await writer.put('/api/tasks', { id: 'T-W001', owner: 'modeler' });
  check('PT3 非 captain 改 owner 403', result.ok === false && /owner/.test(result.error || ''), JSON.stringify(result));
  result = await coder.put('/api/tasks', { id: 'T-W001', owner: 'modeler' });
  check('PT3 captain 改 owner OK', result.ok === true, JSON.stringify(result));
}

console.log('\n[PT4] 回程卡');
{
  let result = await writer.post('/api/backcard', { title: '问题卡', owner: 'modeler' });
  check('PT4 writer 回程卡', result.ok === true && /^T-W00\d$/.test(result.id || ''), JSON.stringify(result));
  const text = readFileSync(path.join(ROOT, 'equal', 'tasks', `${result.id}.md`), 'utf8');
  check('PT4 owner/origin/createdBy', /^owner: modeler$/m.test(text) && /^origin: writer$/m.test(text) && /^createdBy: writer$/m.test(text));
  result = await writer.post('/api/backcard', { title: '问题卡2', owner: 'writer' });
  check('PT4 equal 可指定 owner', result.ok === true, JSON.stringify(result));
}

console.log('\n[PT5] 非法 team.json');
{
  const ws = makeWs('bad', { version: 1, captain: 'nobody', permissions: { mode: 'equal' } });
  const bad = await startInstance({ ws, localDir: path.join(ROOT, 'local-bad'), port: await freePort(), role: 'coder' });
  const state = await bad.get('/api/state');
  check('PT5 teamError 可见', !!state.teamError && /captain/.test(state.teamError), state.teamError || '');
  const result = await bad.post('/api/tasks', { title: 'x', owner: 'coder' });
  check('PT5 非法配置不放开建卡', result.ok === false, JSON.stringify(result));
  bad.dispose();
}

console.log('\n==== ' + pass + ' passed, ' + fail + ' failed ====');
for (const instance of [legacy, coder, modeler, writer]) { try { instance?.dispose(); } catch {} }
try { rmSync(ROOT, { recursive: true, force: true }); } catch {}
process.exit(fail === 0 ? 0 : 1);
