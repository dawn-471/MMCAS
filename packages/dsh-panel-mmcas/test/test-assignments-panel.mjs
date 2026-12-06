#!/usr/bin/env node
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { apply } from '../lib/index.js';

const ROOT = mkdtempSync(path.join(tmpdir(), 'mmcas-assign-panel-'));
let pass = 0;
let fail = 0;
function check(name, condition, extra) {
  if (condition) { pass++; console.log('  PASS  ' + name + (extra ? '  [' + extra + ']' : '')); }
  else { fail++; console.log('  FAIL  ' + name + (extra ? '  [' + extra + ']' : '')); }
}
function makeWs() {
  const ws = path.join(ROOT, 'ws');
  mkdirSync(path.join(ws, 'tasks'), { recursive: true });
  mkdirSync(path.join(ws, 'notices'), { recursive: true });
  return ws;
}
function writeCard(ws, id) {
  writeFileSync(path.join(ws, 'tasks', `${id}.md`), `---\nid: ${id}\ntitle: ${id}\nstatus: todo\nowner: coder\npriority: P1\ncreated: 2026-11-14\nupdated: 2026-11-14\ndeps: []\n---\n## 目标\n${id}\n\n## 产出物\n- [ ]\n\n## 进度记录\n\n## 批注\n`);
}
function cardStatus(ws, id) {
  const text = readFileSync(path.join(ws, 'tasks', `${id}.md`), 'utf8');
  return (text.match(/^status: (.*)$/m) || [])[1]?.trim();
}
async function waitPort(port, tries = 50) {
  for (let i = 0; i < tries; i++) {
    try { const response = await fetch(`http://127.0.0.1:${port}/api/state`); if (response.ok) return true; } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return false;
}

const WS = makeWs();
const LOCAL = path.join(ROOT, 'local');
writeCard(WS, 'T-001');
let failInjection = true;
let seq = 0;
const created = [];
const sessions = [];
const agents = new Map();
const disposers = [];
function addAgent(id) {
  agents.set(id, {
    followup: (msg) => {
      if (failInjection) throw new Error('inject boom');
      return true;
    },
    steer: () => true,
  });
}
const ctx = {
  logger: { info: () => {}, warn: () => {}, error: () => {} },
  sessions: { list: () => sessions },
  agents: { get: (id) => agents.get(id) || null },
  tokenMeter: { measure: () => ({ totalTokens: 0, surfaceTokens: 0, nodes: [] }) },
  sessionController: {
    create: async () => {
      const id = `sess-${++seq}`;
      created.push(id);
      sessions.push({ id, updatedAt: Date.now() });
      addAgent(id);
      return { sessionId: id };
    },
    rename: async (request) => ({ title: request.title, seq: 1 }),
    prompt: async (request, signal) => {
      if (!signal || typeof signal.throwIfAborted !== 'function') throw new Error('missing signal');
      signal.throwIfAborted();
      if (failInjection) throw new Error('prompt boom');
      return { accepted: true };
    },
  },
  on: (event, fn) => { if (event === 'dispose') disposers.push(fn); },
};

apply(ctx, { workspaceDir: WS, localDir: LOCAL, role: 'coder', port: 59140, autoSync: false, a2a: false });
await waitPort(59140);

async function post(p, body) {
  const response = await fetch(`http://127.0.0.1:59140${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
  return response.json();
}
async function state() {
  const response = await fetch('http://127.0.0.1:59140/api/state');
  return response.json();
}
function readAssignments() {
  try { return JSON.parse(readFileSync(path.join(LOCAL, 'coder', 'assignments.json'), 'utf8')).items; } catch { return []; }
}

console.log('\n[AP1] 注入失败 → 同一 session 重试');
{
  await post('/api/poller', { mode: 'auto' });
  await post('/api/poller/now', {});
  await post('/api/poller/now', {});
  check('AP1 只创建一个会话', created.length === 1, JSON.stringify(created));
  check('AP1 卡片回滚 todo', cardStatus(WS, 'T-001') === 'todo', cardStatus(WS, 'T-001'));
  const items = readAssignments();
  check('AP1 assignment failed', items.some((item) => item.cardId === 'T-001' && item.outcome === 'failed'), JSON.stringify(items.slice(-2)));
  const data = await state();
  const card = (data.cards || []).find((item) => item.id === 'T-001');
  check('AP1 stage=delivery-failed', card?.stage === 'delivery-failed', JSON.stringify(card || {}));
  check('AP1 needsPerson', card?.needsPerson === true);
}

console.log('\n[AP2] 恢复投递 → working');
{
  await new Promise((resolve) => setTimeout(resolve, 2200));
  failInjection = false;
  await post('/api/poller/now', {});
  check('AP2 仍复用同一会话', created.length === 1, JSON.stringify(created));
  check('AP2 卡片 doing', cardStatus(WS, 'T-001') === 'doing', cardStatus(WS, 'T-001'));
  const data = await state();
  const card = (data.cards || []).find((item) => item.id === 'T-001');
  check('AP2 stage=working', card?.stage === 'working', JSON.stringify(card || {}));
  check('AP2 assignment running', card?.assignment?.state === 'running', JSON.stringify(card?.assignment || {}));
}

console.log('\n==== ' + pass + ' passed, ' + fail + ' failed ====');
for (const fn of disposers) { try { fn(); } catch {} }
try { rmSync(ROOT, { recursive: true, force: true }); } catch {}
process.exit(fail === 0 ? 0 : 1);
