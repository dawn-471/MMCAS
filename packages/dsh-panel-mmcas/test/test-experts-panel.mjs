#!/usr/bin/env node
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { apply } from '../lib/index.js';

const ROOT = mkdtempSync(path.join(tmpdir(), 'mmcas-experts-panel-'));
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
function writeTeam(ws, mode) {
  writeFileSync(path.join(ws, 'team.json'), JSON.stringify({
    version: 1,
    captain: 'coder',
    permissions: { mode: 'equal' },
    experts: {
      host: 'coder',
      mode,
      guide: { enabled: true, triggers: ['card.created:P0'], dailyBudgetCny: 50 },
      reviewer: { enabled: true, triggers: ['card.done'], dailyBudgetCny: 30 },
    },
  }, null, 2) + '\n');
}
function writeCard(ws, id, { status = 'todo', owner = 'coder', priority = 'P1' } = {}) {
  writeFileSync(path.join(ws, 'tasks', `${id}.md`), `---\nid: ${id}\ntitle: ${id}\nstatus: ${status}\nowner: ${owner}\npriority: ${priority}\ncreated: 2026-11-15\nupdated: 2026-11-15\ndeps: []\n---\n## 目标\n${id}\n\n## 产出物\n- [ ]\n\n## 进度记录\n\n## 批注\n`);
}
async function waitPort(port, tries = 50) {
  for (let i = 0; i < tries; i++) {
    try { const response = await fetch(`http://127.0.0.1:${port}/api/state`); if (response.ok) return true; } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return false;
}
async function start(port, role) {
  const disposers = [];
  const ctx = {
    logger: { info: () => {}, warn: () => {}, error: () => {} },
    sessions: { list: () => [] },
    agents: { get: () => null },
    tokenMeter: { measure: () => ({ totalTokens: 0, surfaceTokens: 0, nodes: [] }) },
    on: (event, fn) => { if (event === 'dispose') disposers.push(fn); },
  };
  apply(ctx, { workspaceDir: WS, localDir: path.join(ROOT, 'local-' + role), role, port, autoSync: false, a2a: false });
  await waitPort(port);
  return {
    async scan() { const r = await fetch(`http://127.0.0.1:${port}/api/experts/scan`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }); return r.json(); },
    async status() { const r = await fetch(`http://127.0.0.1:${port}/api/experts/status`); return r.json(); },
    dispose() { for (const fn of disposers) { try { fn(); } catch {} } },
  };
}

const WS = makeWs();
writeTeam(WS, 'observe');
writeCard(WS, 'T-001');
const coder = await start(59060, 'coder');

console.log('\n[EP1] observe baseline + 触发');
{
  let result = await coder.scan();
  check('EP1 baseline 无触发', result.ok && Array.isArray(result.triggers) && result.triggers.length === 0, JSON.stringify(result));
  writeCard(WS, 'T-002', { priority: 'P0' });
  result = await coder.scan();
  check('EP1 observe would', result.triggers?.some((t) => t.rule === 'card.created:P0' && t.action === 'would'), JSON.stringify(result.triggers || []));
  const notices = readdirSync(path.join(WS, 'notices')).filter((f) => f.endsWith('.md'));
  check('EP1 observe 不发通知', notices.length === 0, JSON.stringify(notices));
  const status = await coder.status();
  check('EP1 status host/mode', status.host === 'coder' && status.mode === 'observe' && status.isHost === true, JSON.stringify(status));
  check('EP1 status pending', status.pending >= 1, JSON.stringify(status));
}

console.log('\n[EP2] notify 触发通知');
{
  writeTeam(WS, 'notify');
  writeCard(WS, 'T-003', { status: 'todo', owner: 'coder' });
  await coder.scan();
  writeCard(WS, 'T-003', { status: 'done', owner: 'coder' });
  const result = await coder.scan();
  check('EP2 notified', result.triggers?.some((t) => t.mode === 'reviewer' && t.rule === 'card.done' && t.action === 'notified'), JSON.stringify(result.triggers || []));
  const notices = readdirSync(path.join(WS, 'notices')).filter((f) => f.endsWith('.md'));
  check('EP2 通知落盘', notices.length >= 1, JSON.stringify(notices));
  const text = readFileSync(path.join(WS, 'notices', notices[0]), 'utf8');
  check('EP2 通知内容', /专家建议：复审 T-003/.test(text) && /notify 模式/.test(text), text.slice(0, 160));
}

console.log('\n[EP3] host 不匹配');
{
  const modeler = await start(59061, 'modeler');
  const result = await modeler.scan();
  check('EP3 not host', result.skipped === 'not expert host', JSON.stringify(result));
  const status = await modeler.status();
  check('EP3 isHost=false', status.isHost === false && status.host === 'coder', JSON.stringify(status));
  modeler.dispose();
}

console.log('\n==== ' + pass + ' passed, ' + fail + ' failed ====');
coder.dispose();
try { rmSync(ROOT, { recursive: true, force: true }); } catch {}
process.exit(fail === 0 ? 0 : 1);
