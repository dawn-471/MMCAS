#!/usr/bin/env node
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { apply } from '../lib/index.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CORE = path.resolve(HERE, '..', '..', 'core');
const ROOT = mkdtempSync(path.join(tmpdir(), 'mmcas-report-panel-'));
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
  captain: 'coder',
  permissions: { mode: 'equal' },
}, null, 2) + '\n');
writeFileSync(path.join(WS, 'tasks', 'T-001.md'), '---\nid: T-001\ntitle: report test\nstatus: doing\nowner: coder\npriority: P1\ncreated: 2026-11-16\nupdated: 2026-11-16\ndeps: []\n---\n## 目标\nreport test\n\n## 产出物\n- [ ]\n\n## 进度记录\n\n## 批注\n');

const disposers = [];
const ctx = {
  logger: { info: () => {}, warn: () => {}, error: () => {} },
  sessions: { list: () => [] },
  agents: { get: () => null },
  tokenMeter: { measure: () => ({ totalTokens: 0, surfaceTokens: 0, nodes: [] }) },
  on: (event, fn) => { if (event === 'dispose') disposers.push(fn); },
};
apply(ctx, { workspaceDir: WS, localDir: path.join(ROOT, 'local'), role: 'coder', port: 59171, autoSync: false, a2a: false, coreDir: CORE });
await waitPort(59171);

async function post(p, body) {
  const response = await fetch(`http://127.0.0.1:59171${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
  return response.json();
}
async function state() {
  const response = await fetch('http://127.0.0.1:59171/api/state');
  return response.json();
}
function body() {
  return readFileSync(path.join(WS, 'tasks', 'T-001.md'), 'utf8');
}

console.log('\n[RP1] waiting/answer/ready');
{
  let result = await post('/api/tasks/report', { id: 'T-001', state: 'waiting', question: '缺失值？', evidence: 'a.py:1' });
  check('RP1 waiting', result.ok === true, JSON.stringify(result));
  const text = body();
  check('RP1 行格式', /\[coder\|waiting\] 问题：缺失值？ 证据：a.py:1/.test(text), text.slice(-160));
  let data = await state();
  check('RP1 stage awaiting-answer', data.cards?.[0]?.stage === 'awaiting-answer', JSON.stringify(data.cards?.[0] || {}));
  result = await post('/api/tasks/report', { id: 'T-001', state: 'waiting', question: 'again' });
  check('RP1 二次 waiting 拒绝', result.ok === false && /Attention/.test(result.error || ''), JSON.stringify(result));
  result = await post('/api/tasks/report', { id: 'T-001', state: 'answer', note: '用中位数' });
  check('RP1 answer', result.ok === true, JSON.stringify(result));
  data = await state();
  check('RP1 attention 关闭', data.cards?.[0]?.attention === null, JSON.stringify(data.cards?.[0] || {}));
  result = await post('/api/tasks/report', { id: 'T-001', state: 'ready', note: '完成' });
  check('RP1 ready', result.ok === true, JSON.stringify(result));
  data = await state();
  check('RP1 stage ready-unflipped', data.cards?.[0]?.stage === 'ready-unflipped', JSON.stringify(data.cards?.[0] || {}));
}

console.log('\n[RP2] 非法参数');
{
  let result = await post('/api/tasks/report', { id: 'T-001', state: 'nope' });
  check('RP2 非法 state', result.ok === false, JSON.stringify(result));
  result = await post('/api/tasks/report', { id: 'T-001', state: 'waiting' });
  check('RP2 waiting 缺问题', result.ok === false && /--question/.test(result.error || ''), JSON.stringify(result));
}

console.log('\n==== ' + pass + ' passed, ' + fail + ' failed ====');
for (const fn of disposers) { try { fn(); } catch {} }
try { rmSync(ROOT, { recursive: true, force: true }); } catch {}
process.exit(fail === 0 ? 0 : 1);
