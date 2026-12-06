#!/usr/bin/env node
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { apply } from '../lib/index.js';

const ROOT = mkdtempSync(path.join(tmpdir(), 'mmcas-poller-modes-'));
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
function writeCard(ws, id, title = id) {
  writeFileSync(path.join(ws, 'tasks', `${id}.md`), `---\nid: ${id}\ntitle: ${title}\nstatus: todo\nowner: coder\npriority: P1\ncreated: 2026-11-14\nupdated: 2026-11-14\ndeps: []\n---\n## 目标\n${title}\n\n## 产出物\n- [ ]\n\n## 进度记录\n\n## 批注\n`);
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
writeCard(WS, 'T-001', '观察卡');
const disposers = [];
const injected = [];
let seq = 0;
const sessions = [{ id: 's-live', updatedAt: Date.now() }];
const agents = new Map([['s-live', {
  followup: (msg) => injected.push({ sessionId: 's-live', mode: 'queue', text: msg.content[0].text }),
  steer: (msg) => injected.push({ sessionId: 's-live', mode: 'steer', text: msg.content[0].text }),
}]]);
function addAgent(id) {
  agents.set(id, {
    followup: (msg) => injected.push({ sessionId: id, mode: 'queue', text: msg.content[0].text }),
    steer: (msg) => injected.push({ sessionId: id, mode: 'steer', text: msg.content[0].text }),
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
      sessions.push({ id, updatedAt: Date.now() });
      addAgent(id);
      return { sessionId: id };
    },
    rename: async (request) => ({ title: request.title, seq: 1 }),
    prompt: async (request, signal) => {
      if (!signal || typeof signal.throwIfAborted !== 'function') throw new Error('missing signal');
      signal.throwIfAborted();
      injected.push({ sessionId: request.sessionId, mode: request.mode, text: request.content[0].text });
      return { accepted: true };
    },
  },
  on: (event, fn) => { if (event === 'dispose') disposers.push(fn); },
};

apply(ctx, { workspaceDir: WS, localDir: path.join(ROOT, 'local'), role: 'coder', port: 59030, autoSync: false, a2a: false });
await waitPort(59030);

async function post(p, body) {
  const response = await fetch(`http://127.0.0.1:59030${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
  return response.json();
}
async function get(p) {
  const response = await fetch(`http://127.0.0.1:59030${p}`);
  return response.json();
}

console.log('\n[PM1] observe');
{
  let result = await post('/api/poller', { mode: 'observe' });
  check('PM1 mode observe', result.ok && result.mode === 'observe', JSON.stringify(result));
  result = await post('/api/poller/now', {});
  check('PM1 tick wouldClaim', result.tick?.wouldClaim?.includes('T-001') === true, JSON.stringify(result.tick || {}));
  check('PM1 不写卡', cardStatus(WS, 'T-001') === 'todo', cardStatus(WS, 'T-001'));
  check('PM1 不注入', injected.length === 0, JSON.stringify(injected));
}

console.log('\n[PM2] auto');
{
  let result = await post('/api/poller', { mode: 'auto' });
  check('PM2 mode auto', result.ok && result.mode === 'auto', JSON.stringify(result));
  result = await post('/api/poller/now', {});
  check('PM2 自动接取', cardStatus(WS, 'T-001') === 'doing', cardStatus(WS, 'T-001'));
  check('PM2 已注入', injected.length > 0 && /自动接取/.test(injected[0].text), JSON.stringify(injected[0] || {}));
}

console.log('\n[PM3] notify');
{
  writeCard(WS, 'T-002', '提醒卡');
  let result = await post('/api/poller', { mode: 'notify' });
  check('PM3 mode notify', result.ok && result.mode === 'notify', JSON.stringify(result));
  result = await post('/api/poller/now', {});
  check('PM3 不翻牌', cardStatus(WS, 'T-002') === 'todo', cardStatus(WS, 'T-002'));
  const notice = injected.find((item) => /检测到就绪任务 T-002/.test(item.text));
  check('PM3 注入提醒', !!notice, JSON.stringify(injected.slice(-2)));
}

console.log('\n[PM4] off + 旧配置迁移');
{
  let result = await post('/api/poller', { mode: 'off' });
  check('PM4 mode off', result.ok && result.mode === 'off', JSON.stringify(result));
  const status = await get('/api/poller');
  check('PM4 GET mode', status.mode === 'off' && status.enabled === false, JSON.stringify(status).slice(0, 120));
}

console.log('\n==== ' + pass + ' passed, ' + fail + ' failed ====');
for (const fn of disposers) { try { fn(); } catch {} }
try { rmSync(ROOT, { recursive: true, force: true }); } catch {}
process.exit(fail === 0 ? 0 : 1);
